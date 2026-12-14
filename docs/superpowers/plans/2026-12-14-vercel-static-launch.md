# Vercel Static Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable a static-only Vercel launch (`VITE_STATIC_MODE=true`, `VITE_SHOW_STOCK=false`) backed by IndexedDB + `localStorage` + a Service Worker, with real Owner credentials (no sample data or sample logins) while keeping `server/` and `server/tests/` untouched.

**Architecture:** `src/api.js` switches between the existing `/api/*` HTTP backend and `src/staticStore.js` via `VITE_STATIC_MODE === 'true'`. `src/staticStore.js` persists models and JPEG `Blob` photos in IndexedDB (`stock-static-v1`), and users, 12-hour sessions, and activity logs in `localStorage`. `public/sw.js` caches the built app shell for offline use, and `vercel.json` handles SPA rewrites.

**Tech Stack:** React 18, Vite 5, IndexedDB, `localStorage`, Service Worker (`Cache` API), Node `node:test` (for pure static-store unit tests).

**Design Spec:** `docs/superpowers/specs/2026-12-14-vercel-static-launch-design.md`

## Global Constraints

- **Do NOT modify any file under `server/` or `server/tests/`.**
- **No sample models** (`RAW` is not used in static mode; gallery starts with `0` models).
- **No sample logins** (`owner / 111111`, `ravi / 222222`, and `"Development mock: ..."` hint removed from `Login`).
- **No lockout**: Owner account is seeded from `VITE_OWNER_USER` + `VITE_OWNER_PIN` (6-digit PIN), with a first-run `"Create Owner Account"` UI fallback if env vars are unset and no users exist yet.
- `SHOW_STOCK` (`VITE_SHOW_STOCK === 'true'`) remains `false` by default so stock counts, piece statuses, and `"Ready now"` labels stay hidden.

---

## File Structure

- Create: `src/staticStore.js` — browser-local store (IndexedDB `stock-static-v1` + `localStorage` users/sessions/log + `needsSetup()` helper)
- Create: `src/tests/staticStore.test.js` — `node:test` unit tests for static auth, lockout prevention, empty gallery, model create/edit, and activity log
- Create: `public/sw.js` — offline app-shell Service Worker
- Create: `vercel.json` — Vercel SPA rewrite config
- Modify: `src/api.js` — route calls to `src/staticStore.js` when `import.meta.env.VITE_STATIC_MODE === 'true'`
- Modify: `src/App.jsx:32-54` — remove sample login hint and render first-run `"Create Owner Account"` form when `api.needsSetup()` is true
- Modify: `src/main.jsx` — register `/sw.js` in production builds (`import.meta.env.PROD`)
- Modify: `.env.example` — document `VITE_SHOW_STOCK`, `VITE_STATIC_MODE`, `VITE_OWNER_USER`, `VITE_OWNER_NAME`, `VITE_OWNER_PIN`

---

### Task 1: Implement `src/staticStore.js` (IndexedDB + `localStorage` Store & Credentials)

**Files:**
- Create: `src/staticStore.js`
- Test: `src/tests/staticStore.test.js`

**Interfaces:**
- Consumes: `import.meta.env.VITE_OWNER_USER`, `import.meta.env.VITE_OWNER_NAME`, `import.meta.env.VITE_OWNER_PIN` (passed via optional `env` config for testability)
- Produces: `createStaticStore({ env, storage, idbFactory })` and default singleton exports matching `src/api.js` (`ready`, `needsSetup`, `setupOwner`, `session`, `sessionExpiry`, `login`, `logout`, `getLog`, `listModels`, `getModel`, `addStock`, `setStatus`, `setMadeToOrder`, `prepareShare`, `logShare`, `createModel`, `shareFiles`, `updateModel`, `listUsers`, `addUser`, `setActive`, `setRoles`, `resetPin`)

- [ ] **Step 1: Write the failing unit test `src/tests/staticStore.test.js`**

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test src/tests/staticStore.test.js`
Expected: FAIL with `Cannot find module '../staticStore.js'`.

- [ ] **Step 3: Write `src/staticStore.js`**

```js
const USERS_KEY = 'stock.static.users.v1';
const SESSION_KEY = 'stock.session';
const LOG_KEY = 'stock.static.log.v1';
const IDB_NAME = 'stock-static-v1';
const HOURS = 12;

const has = (u, ...r) => Boolean(u?.roles?.some((x) => r.includes(x)));

export function createStaticStore({
  env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {},
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  idbFactory = typeof indexedDB !== 'undefined' ? indexedDB : null,
} = {}) {
  let seq = 1;
  let models = [];

  const readJson = (key, fallback) => {
    try {
      const raw = storage?.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const writeJson = (key, val) => {
    try { storage?.setItem(key, JSON.stringify(val)); } catch { /* ignore quota */ }
  };

  let users = readJson(USERS_KEY, []);
  let log = readJson(LOG_KEY, []);

  function syncEnvOwner() {
    const envUser = String(env?.VITE_OWNER_USER || '').trim().toLowerCase();
    const envPin = String(env?.VITE_OWNER_PIN || '').trim();
    const envName = String(env?.VITE_OWNER_NAME || 'Owner').trim() || 'Owner';
    if (!envUser || !/^\d{6}$/.test(envPin)) return;

    const existing = users.find((u) => u.username === envUser);
    if (!existing) {
      users.push({ username: envUser, name: envName, pin: envPin, roles: ['owner', 'admin'], active: true });
      writeJson(USERS_KEY, users);
    } else if (existing.pin !== envPin || existing.active === false) {
      existing.pin = envPin;
      existing.active = true;
      if (!existing.roles.includes('owner')) existing.roles.push('owner');
      if (!existing.roles.includes('admin')) existing.roles.push('admin');
      writeJson(USERS_KEY, users);
    }
  }
  syncEnvOwner();

  const note = (u, action, detail) => {
    log.push({ id: seq++, at: Date.now(), by: u?.name || 'System', action, detail });
    if (log.length > 500) log = log.slice(-500);
    writeJson(LOG_KEY, log);
  };

  const openDb = () =>
    new Promise((resolve, reject) => {
      if (!idbFactory) return resolve(null);
      const req = idbFactory.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('models')) {
          req.result.createObjectStore('models', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

  const persistModel = (m) => {
    const rec = {
      ...m,
      photos: (m.photos || []).map(({ url, ...p }) => p),
    };
    openDb()
      .then((db) => {
        if (!db) return;
        db.transaction('models', 'readwrite').objectStore('models').put(rec);
      })
      .catch(() => {});
  };

  const ready = openDb()
    .then((db) => {
      if (!db) return [];
      return new Promise((resolve) => {
        const q = db.transaction('models').objectStore('models').getAll();
        q.onsuccess = () => resolve(q.result || []);
        q.onerror = () => resolve([]);
      });
    })
    .then((rows) => {
      models = rows.map((r) => {
        const photos = (r.photos || []).map((p) => ({
          ...p,
          url: p.blob && typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(p.blob) : '',
        }));
        seq = Math.max(seq, Number(r.id || 0) + 1);
        photos.forEach((p) => { seq = Math.max(seq, Number(p.id || 0) + 1); });
        (r.pieces || []).forEach((p) => { seq = Math.max(seq, Number(p.id || 0) + 1); });
        return { ...r, pieces: r.pieces || [], photos };
      });
    })
    .catch(() => {});

  const session = {
    get() {
      const s = readJson(SESSION_KEY, null);
      return s && s.expires > Date.now() ? s.user : null;
    },
  };

  const sessionExpiry = () => readJson(SESSION_KEY, null)?.expires || 0;

  const needsSetup = () => users.length === 0;

  const setupOwner = async ({ name, username, pin }) => {
    if (users.length > 0) throw new Error('Owner account already exists');
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    if (!cleanName || !cleanUser) throw new Error('Enter a name and username');
    if (!/^\d{6}$/.test(String(pin || ''))) throw new Error('The PIN must be 6 digits');

    const record = { username: cleanUser, name: cleanName, pin: String(pin), roles: ['owner', 'admin'], active: true };
    users.push(record);
    writeJson(USERS_KEY, users);
    const user = { name: record.name, username: record.username, roles: record.roles };
    writeJson(SESSION_KEY, { user, expires: Date.now() + HOURS * 3600e3 });
    note(user, 'login', {});
    return user;
  };

  const login = async (username, pin) => {
    if (!/^\d{6}$/.test(String(pin || ''))) throw new Error('The PIN must be 6 digits');
    const clean = String(username || '').trim().toLowerCase();
    const u = users.find((x) => x.username === clean && x.pin === pin && x.active !== false);
    if (!u) throw new Error('Wrong username or PIN');
    const user = { name: u.name, username: u.username, roles: u.roles };
    writeJson(SESSION_KEY, { user, expires: Date.now() + HOURS * 3600e3 });
    note(user, 'login', {});
    return user;
  };

  const logout = () => {
    try { storage?.removeItem(SESSION_KEY); } catch { /* ignore */ }
  };

  const getLog = async () => [...log];

  const listModels = async ({ q = '', cat = 'All', avail = 'any', cursor = 0, limit = 40, showHidden = false } = {}) => {
    const s = String(q).trim().toLowerCase();
    const filtered = [...models]
      .sort((a, b) => b.id - a.id)
      .filter((m) => {
        const inStock = (m.pieces || []).filter((p) => p.status === 'in_stock').length;
        const okCat = cat === 'All' || cat === m.category;
        const okAvail = avail === 'any' || (avail === 'in_stock' && inStock > 0) || (avail === 'past' && inStock === 0);
        return (showHidden || !m.hidden) && okCat && okAvail && m.name.toLowerCase().includes(s);
      });
    const end = cursor + limit;
    return { total: filtered.length, items: filtered.slice(cursor, end), next: end < filtered.length ? end : null };
  };

  const getModel = async (id) => {
    const m = models.find((x) => x.id === Number(id));
    if (!m) throw new Error('Model not found');
    return m;
  };

  const createModel = async (u, f) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can create models');
    if (!String(f.name || '').trim()) throw new Error('Enter a name');
    if (!String(f.size || '').trim()) throw new Error('Enter a size');
    if (!(Number(f.price) > 0)) throw new Error('Enter a price');
    if (!f.photos?.length) throw new Error('Add at least one photo');
    const photos = f.photos.map((p) => ({
      id: seq++,
      blob: p.blob,
      w: p.w,
      h: p.h,
      url: p.url || (p.blob && typeof URL !== 'undefined' ? URL.createObjectURL(p.blob) : ''),
    }));
    const m = {
      id: Math.max(0, ...models.map((x) => x.id)) + 1,
      name: f.name.trim(),
      category: f.category,
      size: f.size.trim(),
      material: f.material,
      price: Math.round(Number(f.price)),
      pieces: [],
      photos,
      ratio: [photos[0].w, photos[0].h],
      hidden: false,
      created: true,
    };
    models.push(m);
    note(u, 'create_model', { model: m.name });
    persistModel(m);
    return m;
  };

  const updateModel = async (u, mid, f) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can edit models');
    const m = models.find((x) => x.id === Number(mid));
    if (!m) throw new Error('Model not found');

    const fields = ['name', 'size', 'category', 'material'];
    for (const k of fields) {
      if (f[k] !== undefined) {
        const val = String(f[k]).trim();
        if (!val) throw new Error(`Enter a ${k}`);
        if (val !== m[k]) {
          note(u, 'update_model', { model: m.name, field: k, from: m[k], to: val });
          m[k] = val;
        }
      }
    }
    if (f.price !== undefined) {
      const nextPrice = Math.round(Number(f.price));
      if (!(nextPrice > 0)) throw new Error('Enter a price');
      if (nextPrice !== m.price) {
        note(u, 'update_model', { model: m.name, field: 'price', from: m.price, to: nextPrice });
        m.price = nextPrice;
      }
    }
    if (f.hidden !== undefined) {
      const nextHidden = Boolean(f.hidden);
      if (nextHidden !== Boolean(m.hidden)) {
        note(u, 'update_model', { model: m.name, field: 'hidden', from: Boolean(m.hidden), to: nextHidden });
        m.hidden = nextHidden;
      }
    }
    persistModel(m);
    return m;
  };

  const addStock = async (u, mid, count) => {
    const m = await getModel(mid);
    if (!(Number.isInteger(count) && count >= 1 && count <= 50)) throw new Error('Enter a number from 1 to 50');
    for (let i = 0; i < count; i++) m.pieces.push({ id: seq++, status: 'in_stock', madeToOrder: false });
    note(u, 'add_stock', { model: m.name, count });
    persistModel(m);
    return m;
  };

  const setStatus = async (u, mid, pid, status, soldPrice) => {
    const m = await getModel(mid);
    const p = m.pieces.find((x) => x.id === pid);
    if (!p) throw new Error('Piece not found');
    if (p.status === 'sold' && !has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can change a Sold piece');
    if (status === 'sold' && !(Number(soldPrice) > 0)) throw new Error('A Sold piece needs a sold price');
    note(u, 'status', { model: m.name, from: p.status, to: status, oldSoldPrice: p.soldPrice, soldPrice });
    Object.assign(p, { status, soldPrice: status === 'sold' ? Math.round(Number(soldPrice)) : undefined });
    persistModel(m);
    return m;
  };

  const setMadeToOrder = async (u, mid, pid, on) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can change this');
    const m = await getModel(mid);
    if (m.material !== 'Natural Marble') throw new Error('Only Natural Marble pieces can be made to order');
    const p = m.pieces.find((x) => x.id === pid);
    if (!p) throw new Error('Piece not found');
    note(u, 'made_to_order', { model: m.name, to: Boolean(on) });
    p.madeToOrder = Boolean(on);
    persistModel(m);
    return m;
  };

  const logShare = async (u, ids) => { note(u, 'share', { models: ids }); };

  const shareFiles = async (ids) =>
    ids
      .map((id) => models.find((m) => m.id === id))
      .filter((m) => m?.photos?.length && m.photos[0].blob)
      .map((m) => new File([m.photos[0].blob], `${m.name}.jpg`, { type: m.photos[0].blob.type || 'image/jpeg' }));

  const adminsLeft = (skip) => users.filter((x) => x.active !== false && x.roles.includes('admin') && x.username !== skip).length;
  const requireAdmin = (u) => { if (!has(u, 'admin')) throw new Error('Only the Admin can manage users'); };

  const listUsers = async (u) => {
    requireAdmin(u);
    return users.map(({ pin, ...rest }) => rest);
  };

  const addUser = async (u, f) => {
    requireAdmin(u);
    const username = String(f.username || '').trim().toLowerCase();
    if (!String(f.name || '').trim() || !username) throw new Error('Enter a name and a username');
    if (users.some((x) => x.username === username)) throw new Error('That username is taken');
    if (!/^\d{6}$/.test(String(f.pin || ''))) throw new Error('The PIN must be 6 digits');
    if (!f.roles?.length) throw new Error('Choose at least one role');
    users.push({ username, pin: String(f.pin), name: f.name.trim(), roles: f.roles, active: true });
    writeJson(USERS_KEY, users);
    note(u, 'user_add', { user: username, roles: f.roles });
    return true;
  };

  const setActive = async (u, username, active) => {
    requireAdmin(u);
    const x = users.find((y) => y.username === username);
    if (!x) throw new Error('User not found');
    if (!active && x.roles.includes('admin') && adminsLeft(username) === 0) throw new Error('There must always be one active Admin');
    x.active = Boolean(active);
    writeJson(USERS_KEY, users);
    note(u, 'user_active', { user: username, active: Boolean(active) });
    return true;
  };

  const setRoles = async (u, username, roles) => {
    requireAdmin(u);
    const x = users.find((y) => y.username === username);
    if (!x) throw new Error('User not found');
    if (!roles?.length) throw new Error('Choose at least one role');
    if (x.roles.includes('admin') && !roles.includes('admin') && adminsLeft(username) === 0) throw new Error('There must always be one active Admin');
    x.roles = roles;
    writeJson(USERS_KEY, users);
    note(u, 'user_roles', { user: username, roles });
    return true;
  };

  const resetPin = async (u, username, pin) => {
    requireAdmin(u);
    if (!/^\d{6}$/.test(String(pin || ''))) throw new Error('The PIN must be 6 digits');
    const x = users.find((y) => y.username === username);
    if (!x) throw new Error('User not found');
    x.pin = String(pin);
    writeJson(USERS_KEY, users);
    note(u, 'user_pin', { user: username });
    return true;
  };

  return {
    ready,
    needsSetup,
    setupOwner,
    session,
    sessionExpiry,
    login,
    logout,
    getLog,
    listModels,
    getModel,
    createModel,
    updateModel,
    addStock,
    setStatus,
    setMadeToOrder,
    logShare,
    shareFiles,
    listUsers,
    addUser,
    setActive,
    setRoles,
    resetPin,
  };
}

export const staticStore = createStaticStore();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test src/tests/staticStore.test.js`
Expected: PASS (`2` tests pass).

---

### Task 2: Wire `src/api.js` Static Mode & Remove Sample Login Hint / Add First-Run Setup in `src/App.jsx`

**Files:**
- Modify: `src/api.js`
- Modify: `src/App.jsx:32-54`

**Interfaces:**
- Consumes: `src/staticStore.js`
- Produces: `api.STATIC_MODE`, `api.needsSetup()`, `api.setupOwner(...)`

- [ ] **Step 1: Update `src/api.js` to delegate to `staticStore` when `VITE_STATIC_MODE === 'true'`**

In `src/api.js`, import `staticStore` and export `STATIC_MODE = import.meta.env.VITE_STATIC_MODE === 'true'`. When `STATIC_MODE` is true:
- `ready`, `session`, `sessionExpiry`, `login`, `logout`, `getLog`, `listModels`, `getModel`, `addStock`, `setStatus`, `setMadeToOrder`, `logShare`, `createModel`, `shareFiles`, `updateModel`, `listUsers`, `addUser`, `setActive`, `setRoles`, `resetPin` delegate directly to `staticStore`.
- `needsSetup = () => (STATIC_MODE ? staticStore.needsSetup() : false)` and `setupOwner = (f) => staticStore.setupOwner(f)`.

- [ ] **Step 2: Update `Login` in `src/App.jsx` (`lines 32-54`)**

Remove `<p className="hint">Development mock: owner / 111111 or ravi / 222222</p>` completely.
When `api.needsSetup()` is `true`, render a `"Create Owner Account"` form (Name, Username, 6-digit PIN) that calls `api.setupOwner({ name, username, pin }).then(onDone, (x) => setErr(x.message))` so the user is never locked out even if Vercel env vars aren't set yet.

- [ ] **Step 3: Run `node --test src/tests/staticStore.test.js` and `npm run build`**

Expected: Unit tests pass and `vite build` succeeds cleanly.

---

### Task 3: Add Offline Service Worker, Vercel Config & Env Documentation

**Files:**
- Create: `public/sw.js`
- Create: `vercel.json`
- Modify: `src/main.jsx`
- Modify: `.env.example`

- [ ] **Step 1: Create `public/sw.js`**

```js
const CACHE = 'gallery-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(['/', '/index.html', '/manifest.webmanifest']))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      });
    })
  );
});
```

- [ ] **Step 2: Register `/sw.js` in `src/main.jsx`**

```jsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

- [ ] **Step 3: Create `vercel.json`**

```json
{
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ]
}
```

- [ ] **Step 4: Update `.env.example`**

```dotenv
PORT=3001
DATABASE_URL=postgres://postgres:CHANGE_ME@localhost:5433/stock_app

# Launch / Vercel static settings
VITE_SHOW_STOCK=false
VITE_STATIC_MODE=true
VITE_OWNER_USER=owner
VITE_OWNER_NAME=Owner
VITE_OWNER_PIN=CHANGE_ME_6_DIGITS
```

- [ ] **Step 5: Verify static build & tests**

Run:
```powershell
node --test src/tests/staticStore.test.js
npm run build
```
Expected: Both pass with exit code `0`. Verify `server/` has zero modifications.
