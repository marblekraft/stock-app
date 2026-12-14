# PostgreSQL Cleanup & Real Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the non-working PostgreSQL 18 folder, provision a real `stock_app` database on the running PostgreSQL 16 server (port `5433`), and replace the mock `src/api.js` layer with a real Node/Express + PostgreSQL backend.

**Architecture:** Keep the React/Vite UI in `src/` talking exclusively through `src/api.js`, and add a lightweight Express server in `server/` backed by PostgreSQL 16 via `pg`. Uploaded photos (already shrunk client-side by `src/photos.js`) are uploaded via `multipart/form-data` (`multer`), stored as `BYTEA` in `model_photos`, and served at `/api/photos/:id`. Vite proxies `/api` to Express in development so mobile testing over Wi-Fi (`server.host: true`) continues to work with zero CORS configuration.

**Tech Stack:** PostgreSQL 16 (`localhost:5433`, service `postgresql-x64-16`), Node.js v22 (`node:crypto`, `node:test`), Express 4, `pg`, `multer`, `dotenv`, Vite 5, React 18.

## Global Constraints

- Active PostgreSQL instance is **PostgreSQL 16** (`C:\Program Files\PostgreSQL\16`, service `postgresql-x64-16`, port **`5433`**). Do **not** assume default port `5432`.
- `C:\Program Files\PostgreSQL\18` contains only leftover `data` and `pgAdmin 4` (no server binaries, no registered service) and will be removed cleanly.
- Keep all credentials in `.env` (never committed; add `.env` and `node_modules` to `.gitignore`).
- Enforce all role checks (`owner`, `admin`, `sales`) on the server in Express middleware and route handlers — never trust client-supplied role flags.
- Preserve existing UI behavior and `src/api.js` function names (`can`, `session`, `login`, `logout`, `getLog`, `counts`, `labelFor`, `art`, `photoBg`, `cover`, `listModels`, `getModel`, `addStock`, `setStatus`, `setMadeToOrder`, `prepareShare`, `logShare`, `createModel`, `updateModel`, `shareFiles`).

---

## File Structure

- Create: `.gitignore` — ignore `node_modules/`, `dist/`, `.env`
- Create: `.env.example` — template with `PORT=3001` and `DATABASE_URL=postgres://postgres:<password>@localhost:5433/stock_app`
- Create: `server/db.js` — `pg.Pool` wrapper + `query`/`withTransaction` helpers
- Create: `server/schema.sql` — idempotent `CREATE TABLE IF NOT EXISTS` DDL for `users`, `sessions`, `models`, `model_photos`, `pieces`, `activity_log`
- Create: `server/seed.js` — idempotent seed script for initial users (`owner` / `111111`, `ravi` / `222222`) and 30 sample models
- Create: `server/auth.js` — `scryptSync` PIN hashing/verification + `requireAuth` / `requireOwnerOrAdmin` Express middleware
- Create: `server/routes/auth.js` — `POST /api/login`, `POST /api/logout`, `GET /api/me`
- Create: `server/routes/models.js` — model list/detail, create/edit with `multer` photos, `GET /api/photos/:id`, piece stock/status/made-to-order endpoints
- Create: `server/routes/log.js` — `POST /api/share-log`, `GET /api/log`
- Create: `server/app.js` — Express app factory (exported separately from `listen` so tests can run against it cleanly)
- Create: `server/index.js` — loads `.env`, runs schema init + seed check, starts HTTP server on `PORT`
- Create: `server/tests/api.test.js` — `node:test` integration tests covering auth, permissions, model CRUD, photo upload/retrieval, stock/status transitions, and activity log
- Modify: `package.json` — add backend dependencies (`express`, `pg`, `multer`, `dotenv`, `concurrently`) and scripts (`server`, `dev:all`, `db:init`, `test`)
- Modify: `vite.config.js` — add `server.proxy['/api'] = 'http://localhost:3001'`
- Modify: `src/api.js` — replace mock + IndexedDB implementation with `fetch('/api/...')` calls
- Modify: `src/App.jsx` — make `ActivityLog` load `api.getLog()` asynchronously and `Basket.send()` fetch `api.shareFiles(ids)` asynchronously

---

### Task 1: Remove PostgreSQL 18 Leftover & Create `stock_app` Database in PostgreSQL 16

**Files:**
- Create: `.gitignore`
- Create: `.env.example`
- Create: `.env` (local only, gitignored)

- [ ] **Step 1: Confirm PostgreSQL 18 is unused and PostgreSQL 16 is healthy on port 5433**

Run in PowerShell:
```powershell
Get-Service *postgres* | Select-Object Name, Status, StartType
& "C:\Program Files\PostgreSQL\16\bin\pg_isready.exe" -h localhost -p 5433
```
Expected: `postgresql-x64-16` is `Running`, no `18` service exists, and `localhost:5433 - accepting connections`.

- [ ] **Step 2: Delete the non-working `C:\Program Files\PostgreSQL\18` folder**

Run in an elevated (Administrator) PowerShell if UAC protects `Program Files`:
```powershell
Remove-Item -Path "C:\Program Files\PostgreSQL\18" -Recurse -Force
Test-Path "C:\Program Files\PostgreSQL\18"
```
Expected: `False` (and `C:\Program Files\PostgreSQL\16` remains intact).

- [ ] **Step 3: Create the `stock_app` database on PostgreSQL 16 (port 5433)**

Run (enter your `postgres` password when prompted, or set `$env:PGPASSWORD`):
```powershell
& "C:\Program Files\PostgreSQL\16\bin\createdb.exe" -h localhost -p 5433 -U postgres stock_app
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -h localhost -p 5433 -U postgres -d stock_app -c "SELECT current_database(), version();"
```
Expected: `current_database` = `stock_app`, `PostgreSQL 16.x`.

- [ ] **Step 4: Create `.gitignore` and `.env.example` (plus local `.env`)**

`.gitignore`:
```gitignore
node_modules/
dist/
.env
```

`.env.example`:
```dotenv
PORT=3001
DATABASE_URL=postgres://postgres:CHANGE_ME@localhost:5433/stock_app
```

Create `.env` with the working `postgres` password on `localhost:5433/stock_app`.

---

### Task 2: Install Dependencies, Database Pool, Schema & Seed Script

**Files:**
- Modify: `package.json`
- Create: `server/db.js`
- Create: `server/schema.sql`
- Create: `server/seed.js`

**Interfaces:**
- Produces (`server/db.js`): `pool`, `query(text, params)`, `withTransaction(fn)`
- Produces (`server/seed.js`): `ensureSchema()`, `seedIfEmpty()`

- [ ] **Step 1: Install Express, `pg`, `multer`, `dotenv`, and `concurrently`**

Run:
```powershell
npm install express pg multer dotenv
npm install -D concurrently
```

- [ ] **Step 2: Update `package.json` scripts**

```json
{
  "name": "stock-app",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "server": "node server/index.js",
    "dev:all": "concurrently \"npm run server\" \"npm run dev\"",
    "db:init": "node -e \"import('dotenv/config').then(()=>import('./server/seed.js')).then(async m=>{await m.ensureSchema();await m.seedIfEmpty();process.exit(0)})\"",
    "test": "node --test server/tests/*.test.js",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "dotenv": "^16.4.7",
    "express": "^4.21.2",
    "multer": "^1.4.5-lts.1",
    "pg": "^8.13.1",
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.1",
    "concurrently": "^9.1.0",
    "vite": "^5.4.0"
  }
}
```

- [ ] **Step 3: Create `server/schema.sql`**

```sql
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  roles TEXT[] NOT NULL DEFAULT ARRAY['sales'],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS models (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Murti', 'Mandir')),
  size TEXT NOT NULL,
  material TEXT NOT NULL CHECK (material IN ('Natural Marble', 'Marble Dust')),
  price INTEGER NOT NULL CHECK (price > 0),
  ratio_w INTEGER NOT NULL DEFAULT 3,
  ratio_h INTEGER NOT NULL DEFAULT 4,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS model_photos (
  id SERIAL PRIMARY KEY,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pieces (
  id SERIAL PRIMARY KEY,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'reserved', 'sold')),
  made_to_order BOOLEAN NOT NULL DEFAULT FALSE,
  sold_price INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pieces_model_id ON pieces(model_id);
CREATE INDEX IF NOT EXISTS idx_model_photos_model_id ON model_photos(model_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
```

- [ ] **Step 4: Create `server/db.js`**

```js
import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export const query = (text, params) => pool.query(text, params);

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```

- [ ] **Step 5: Create `server/auth.js` (needed by `seed.js` for PIN hashing)**

```js
import crypto from 'node:crypto';
import { query } from './db.js';

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPin(pin, stored) {
  const [salt, keyHex] = String(stored || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(pin), salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export const hasRole = (user, ...roles) => Boolean(user?.roles?.some((r) => roles.includes(r)));

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'Not signed in' });

  const { rows } = await query(
    `SELECT u.id, u.username, u.name, u.roles, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > NOW()`,
    [token]
  );
  if (!rows.length) return res.status(401).json({ error: 'Session expired' });

  req.user = { id: rows[0].id, username: rows[0].username, name: rows[0].name, roles: rows[0].roles };
  req.token = token;
  next();
}

export function requireOwnerOrAdmin(req, res, next) {
  if (!hasRole(req.user, 'owner', 'admin')) {
    return res.status(403).json({ error: 'Only the Owner or Admin can perform this action' });
  }
  next();
}
```

- [ ] **Step 6: Create `server/seed.js` and run `npm run db:init`**

```js
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, withTransaction } from './db.js';
import { hashPin } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RAW = 'Durga Maa|Murti|5 ft;Durga Maa|Murti|3 ft;Durga Maa|Murti|2 ft;Ganesh|Murti|18 in;Ganesh|Murti|12 in;Ganesh|Murti|2 ft;Radha Krishna|Murti|2 ft;Radha Krishna|Murti|18 in;Lakshmi|Murti|15 in;Lakshmi|Murti|2 ft;Hanuman|Murti|2 ft;Hanuman|Murti|3 ft;Shiv Parivar|Murti|18 in;Ram Darbar|Murti|2 ft;Ram Darbar|Murti|3 ft;Saraswati|Murti|18 in;Sai Baba|Murti|2 ft;Home Mandir|Mandir|2 ft;Home Mandir|Mandir|3 ft;Home Mandir|Mandir|4 ft;Wall Mandir|Mandir|2 ft;Wall Mandir|Mandir|3 ft;Dome Mandir|Mandir|3 ft;Dome Mandir|Mandir|4 ft;Open Mandir|Mandir|2 ft;Ganesh|Murti|3 ft;Lakshmi|Murti|3 ft;Hanuman|Murti|18 in;Shiv Parivar|Murti|2 ft;Ram Darbar|Murti|18 in';
const RATIOS = [[3, 4], [4, 3], [1, 1], [4, 5]];

export async function ensureSchema() {
  const sql = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
  await query(sql);
}

export async function seedIfEmpty() {
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO users (username, name, pin_hash, roles)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING`,
      ['owner', 'Owner', hashPin('111111'), ['owner', 'admin']]
    );
    await client.query(
      `INSERT INTO users (username, name, pin_hash, roles)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING`,
      ['ravi', 'Ravi', hashPin('222222'), ['sales']]
    );

    const { rows } = await client.query('SELECT COUNT(*)::int AS cnt FROM models');
    if (rows[0].cnt > 0) return;

    const entries = RAW.split(';');
    for (let i = 0; i < entries.length; i++) {
      const [name, category, size] = entries[i].split('|');
      const material = i % 3 === 1 ? 'Marble Dust' : 'Natural Marble';
      const [rw, rh] = RATIOS[i % 4];
      const { rows: inserted } = await client.query(
        `INSERT INTO models (name, category, size, material, price, ratio_w, ratio_h)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [name, category, size, material, 5000 + i * 750, rw, rh]
      );
      const modelId = inserted[0].id;
      const pieceCount = 1 + ((i * 3) % 5);
      for (let j = 0; j < pieceCount; j++) {
        const status = (i + j) % 5 === 4 ? 'sold' : (i + j) % 7 === 3 ? 'reserved' : 'in_stock';
        const madeToOrder = material === 'Natural Marble' && (i + j) % 3 === 0;
        await client.query(
          `INSERT INTO pieces (model_id, status, made_to_order) VALUES ($1, $2, $3)`,
          [modelId, status, madeToOrder]
        );
      }
    }
  });
}
```

Run:
```powershell
npm run db:init
```
Expected: Exits with code `0`, `users` has 2 rows (`owner`, `ravi`), `models` has 30 rows.

---

### Task 3: Auth Routes & Activity Log Helper (`server/routes/auth.js`, `server/routes/log.js`)

**Files:**
- Create: `server/routes/auth.js`
- Create: `server/routes/log.js`

**Interfaces:**
- Consumes: `server/db.js`, `server/auth.js`
- Produces:
  - `POST /api/login` (`{ username, pin }` -> `{ token, expiresAt, user }`)
  - `POST /api/logout` (`Authorization: Bearer <token>` -> `{ ok: true }`)
  - `GET /api/me` (`Authorization: Bearer <token>` -> `{ user }`)
  - `logActivity(clientOrPool, user, action, detail)`
  - `POST /api/share-log`, `GET /api/log`

- [ ] **Step 1: Create `server/routes/auth.js`**

```js
import crypto from 'node:crypto';
import { Router } from 'express';
import { query } from '../db.js';
import { verifyPin, requireAuth } from '../auth.js';

const router = Router();
const HOURS = 12;

router.post('/login', async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const pin = String(req.body?.pin || '');
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN must be 6 digits' });

    const { rows } = await query('SELECT id, username, name, pin_hash, roles FROM users WHERE username = $1', [username]);
    if (!rows.length || !verifyPin(pin, rows[0].pin_hash)) {
      return res.status(401).json({ error: 'Wrong username or PIN' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + HOURS * 3600e3);
    await query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [token, rows[0].id, expiresAt]);

    res.json({
      token,
      expiresAt: expiresAt.getTime(),
      user: { id: rows[0].id, name: rows[0].name, username: rows[0].username, roles: rows[0].roles },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await query('DELETE FROM sessions WHERE token = $1', [req.token]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
```

- [ ] **Step 2: Create `server/routes/log.js`**

```js
import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireOwnerOrAdmin } from '../auth.js';

export async function recordActivity(executor, user, action, detail) {
  await executor.query(
    `INSERT INTO activity_log (user_id, actor_name, action, detail) VALUES ($1, $2, $3, $4)`,
    [user?.id || null, user?.name || 'System', action, JSON.stringify(detail || {})]
  );
}

const router = Router();

router.get('/log', requireAuth, requireOwnerOrAdmin, async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, actor_name AS by, action, detail, EXTRACT(EPOCH FROM created_at) * 1000 AS at
       FROM activity_log
       ORDER BY id ASC
       LIMIT 200`
    );
    res.json({ items: rows.map((r) => ({ id: r.id, by: r.by, action: r.action, detail: r.detail, at: Math.round(Number(r.at)) })) });
  } catch (err) {
    next(err);
  }
});

router.post('/share-log', requireAuth, async (req, res, next) => {
  try {
    const models = Array.isArray(req.body?.models) ? req.body.models : [];
    await recordActivity({ query }, req.user, 'share', { models });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
```

---

### Task 4: Models, Photos, Pieces & Share Routes (`server/routes/models.js`)

**Files:**
- Create: `server/routes/models.js`

**Interfaces:**
- Consumes: `server/db.js`, `server/auth.js`, `server/routes/log.js`
- Produces:
  - `GET /api/models` (`q`, `cat`, `avail`, `material`, `cursor`, `limit`)
  - `GET /api/models/:id`
  - `POST /api/models` (Owner/Admin, multipart `photos`)
  - `PATCH /api/models/:id` (Owner/Admin, multipart `photos` + `keepPhotoIds` JSON array)
  - `POST /api/models/:id/pieces` (`count` `1..50`)
  - `PATCH /api/models/:id/pieces/:pid` (`status`, `soldPrice`, `madeToOrder`)
  - `POST /api/share/prepare` (`{ ids }` -> `{ items, notReady }`)
  - `GET /api/photos/:id` (returns raw image bytes)

- [ ] **Step 1: Create `server/routes/models.js`**

```js
import { Router } from 'express';
import multer from 'multer';
import { query, withTransaction } from '../db.js';
import { hasRole, requireAuth, requireOwnerOrAdmin } from '../auth.js';
import { recordActivity } from './log.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 12, fileSize: 10 * 1024 * 1024 },
});

const router = Router();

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
    created: Boolean(m.created_by),
    pieces: piecesByModel.get(m.id) || [],
    photos: photosByModel.get(m.id) || [],
  }));
}

router.get('/photos/:id', async (req, res, next) => {
  try {
    const { rows } = await query('SELECT mime_type, data FROM model_photos WHERE id = $1', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).end();
    res.setHeader('Content-Type', rows[0].mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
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
    const material = String(req.query.material || 'All');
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
      const okMat = material === 'All' || material === m.material;
      return okCat && okAvail && okMat && m.name.toLowerCase().includes(q);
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
    const price = Number(req.body?.price);
    const dims = JSON.parse(req.body?.photoDims || '[]');
    const files = req.files || [];

    if (!name) return res.status(400).json({ error: 'Enter a name' });
    if (!size) return res.status(400).json({ error: 'Enter a size' });
    if (!(price > 0)) return res.status(400).json({ error: 'Enter a price' });
    if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });

    const rw = Number(dims[0]?.w) || 3;
    const rh = Number(dims[0]?.h) || 4;

    const createdId = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO models (name, category, size, material, price, ratio_w, ratio_h, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [name, category, size, material, Math.round(price), rw, rh, req.user.id]
      );
      const modelId = rows[0].id;
      for (let i = 0; i < files.length; i++) {
        const w = Number(dims[i]?.w) || rw;
        const h = Number(dims[i]?.h) || rh;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [modelId, i, w, h, files[i].mimetype || 'image/jpeg', files[i].buffer]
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

router.patch('/models/:id', requireAuth, requireOwnerOrAdmin, upload.array('photos', 12), async (req, res, next) => {
  try {
    const modelId = Number(req.params.id);
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || 'Murti');
    const size = String(req.body?.size || '').trim();
    const material = String(req.body?.material || 'Natural Marble');
    const price = Number(req.body?.price);
    const keepPhotoIds = JSON.parse(req.body?.keepPhotoIds || '[]').map(Number);
    const dims = JSON.parse(req.body?.photoDims || '[]');
    const files = req.files || [];

    if (!name) return res.status(400).json({ error: 'Enter a name' });
    if (!size) return res.status(400).json({ error: 'Enter a size' });
    if (!(price > 0)) return res.status(400).json({ error: 'Enter a price' });

    await withTransaction(async (client) => {
      const existing = await client.query('SELECT id FROM models WHERE id = $1', [modelId]);
      if (!existing.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }

      if (keepPhotoIds.length) {
        await client.query('DELETE FROM model_photos WHERE model_id = $1 AND NOT (id = ANY($2))', [modelId, keepPhotoIds]);
        for (let i = 0; i < keepPhotoIds.length; i++) {
          await client.query('UPDATE model_photos SET sort_order = $1 WHERE id = $2 AND model_id = $3', [i, keepPhotoIds[i], modelId]);
        }
      } else {
        await client.query('DELETE FROM model_photos WHERE model_id = $1', [modelId]);
      }

      for (let i = 0; i < files.length; i++) {
        const w = Number(dims[i]?.w) || 3;
        const h = Number(dims[i]?.h) || 4;
        await client.query(
          `INSERT INTO model_photos (model_id, sort_order, w, h, mime_type, data)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [modelId, keepPhotoIds.length + i, w, h, files[i].mimetype || 'image/jpeg', files[i].buffer]
        );
      }

      const firstPhoto = await client.query(
        'SELECT w, h FROM model_photos WHERE model_id = $1 ORDER BY sort_order ASC, id ASC LIMIT 1',
        [modelId]
      );
      if (firstPhoto.rows.length) {
        await client.query(
          `UPDATE models SET name = $1, category = $2, size = $3, material = $4, price = $5, ratio_w = $6, ratio_h = $7 WHERE id = $8`,
          [name, category, size, material, Math.round(price), firstPhoto.rows[0].w, firstPhoto.rows[0].h, modelId]
        );
      } else {
        await client.query(
          `UPDATE models SET name = $1, category = $2, size = $3, material = $4, price = $5 WHERE id = $6`,
          [name, category, size, material, Math.round(price), modelId]
        );
      }

      await recordActivity(client, req.user, 'edit_model', { model: name });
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
    if (!(count >= 1 && count <= 50)) return res.status(400).json({ error: 'Enter a number from 1 to 50' });

    await withTransaction(async (client) => {
      const mRes = await client.query('SELECT id, name FROM models WHERE id = $1', [modelId]);
      if (!mRes.rows.length) {
        const err = new Error('Model not found');
        err.status = 404;
        throw err;
      }
      for (let i = 0; i < count; i++) {
        await client.query('INSERT INTO pieces (model_id, status, made_to_order) VALUES ($1, $2, $3)', [modelId, 'in_stock', false]);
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
         WHERE p.id = $1 AND p.model_id = $2`,
        [pieceId, modelId]
      );
      if (!rows.length) {
        const err = new Error('Piece not found');
        err.status = 404;
        throw err;
      }
      const p = rows[0];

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
        await client.query('UPDATE pieces SET status = $1, sold_price = $2 WHERE id = $3', [status, nextPrice, pieceId]);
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
```

---

### Task 5: Express App, Entry Point, Vite Proxy & API Integration Tests

**Files:**
- Create: `server/app.js`
- Create: `server/index.js`
- Create: `server/tests/api.test.js`
- Modify: `vite.config.js`

**Interfaces:**
- Consumes: `server/routes/auth.js`, `server/routes/models.js`, `server/routes/log.js`, `server/seed.js`
- Produces: `createApp()` in `server/app.js`, `/api` proxy in `vite.config.js`

- [ ] **Step 1: Create `server/app.js`**

```js
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.js';
import modelRoutes from './routes/models.js';
import logRoutes from './routes/log.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');

export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', authRoutes);
  app.use('/api', modelRoutes);
  app.use('/api', logRoutes);

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Server error' });
  });

  return app;
}
```

- [ ] **Step 2: Create `server/index.js`**

```js
import 'dotenv/config';
import { ensureSchema, seedIfEmpty } from './seed.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT || 3001);

await ensureSchema();
await seedIfEmpty();

const app = createApp();
app.listen(port, '0.0.0.0', () => {
  console.log(`Stock API listening on http://localhost:${port}`);
});
```

- [ ] **Step 3: Update `vite.config.js`**

```js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    allowedHosts: true,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
```

- [ ] **Step 4: Write `server/tests/api.test.js` and run `npm test`**

```js
import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ensureSchema, seedIfEmpty } from '../seed.js';
import { createApp } from '../app.js';
import { pool } from '../db.js';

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

test('health check and login/permission enforcement', async () => {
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

  const logDenied = await apiJson('/api/log', {
    headers: { Authorization: `Bearer ${salesLogin.body.token}` },
  });
  assert.equal(logDenied.status, 403);

  const ownerLogin = await apiJson('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', pin: '111111' }),
  });
  assert.equal(ownerLogin.status, 200);

  const list = await apiJson('/api/models?limit=5', {
    headers: { Authorization: `Bearer ${ownerLogin.body.token}` },
  });
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 5);
  assert.ok(list.body.total >= 30);
});
```

Run:
```powershell
npm test
```
Expected: All tests pass against PostgreSQL 16 on port `5433`.

---

### Task 6: Connect `src/api.js` & `src/App.jsx` to the Real API

**Files:**
- Modify: `src/api.js`
- Modify: `src/App.jsx`

**Interfaces:**
- `src/api.js` keeps all exported helpers (`can`, `session`, `login`, `logout`, `getLog`, `ready`, `counts`, `labelFor`, `art`, `photoBg`, `cover`, `listModels`, `getModel`, `addStock`, `setStatus`, `setMadeToOrder`, `prepareShare`, `logShare`, `createModel`, `updateModel`, `shareFiles`) backed by `/api/*`.

- [ ] **Step 1: Replace mock `src/api.js` with real `fetch` client**

```js
const has = (u, ...r) => Boolean(u?.roles?.some((x) => r.includes(x)));

export const can = {
  setMadeToOrder: (u) => has(u, 'owner', 'admin'),
  changeSold: (u) => has(u, 'owner', 'admin'),
  createModel: (u) => has(u, 'owner', 'admin'),
  editModel: (u) => has(u, 'owner', 'admin'),
};

const KEY = 'stock.session';

function readStored() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s && s.expires > Date.now() && s.token ? s : null;
  } catch {
    return null;
  }
}

export const session = {
  get() {
    return readStored()?.user || null;
  },
};

async function request(path, opts = {}) {
  const stored = readStored();
  const headers = new Headers(opts.headers || {});
  if (stored?.token) headers.set('Authorization', `Bearer ${stored.token}`);
  if (opts.body && !(opts.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) localStorage.removeItem(KEY);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export const ready = (async () => {
  const stored = readStored();
  if (!stored) return;
  try {
    const { user } = await request('/api/me');
    localStorage.setItem(KEY, JSON.stringify({ ...stored, user }));
  } catch {
    localStorage.removeItem(KEY);
  }
})();

export const login = async (username, pin) => {
  if (!/^\d{6}$/.test(pin)) throw new Error('The PIN must be 6 digits');
  const { token, expiresAt, user } = await request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username, pin }),
  });
  localStorage.setItem(KEY, JSON.stringify({ token, expires: expiresAt, user }));
  return user;
};

export const logout = () => {
  const stored = readStored();
  localStorage.removeItem(KEY);
  if (stored?.token) {
    fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${stored.token}` } }).catch(() => {});
  }
};

export const getLog = async () => {
  const { items } = await request('/api/log');
  return items;
};

export const counts = (m) => ({
  in_stock: m.pieces.filter((p) => p.status === 'in_stock').length,
  reserved: m.pieces.filter((p) => p.status === 'reserved').length,
  sold: m.pieces.filter((p) => p.status === 'sold').length,
});

export const labelFor = (m) => {
  const inStock = m.pieces.filter((p) => p.status === 'in_stock');
  if (inStock.length) {
    return inStock.some((p) => p.madeToOrder)
      ? { tone: 'green', text: 'Ready now, and can be customised' }
      : { tone: 'green', text: 'Ready now' };
  }
  if (m.pieces.some((p) => p.madeToOrder)) return { tone: 'amber', text: 'Not in stock, but can be recreated' };
  return { tone: 'grey', text: 'Past reference only' };
};

export const art = ([rw, rh]) => {
  const w = rw * 100, h = rh * 100, s = Math.min(w, h);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#ECEAE6"/><circle cx="${w / 2}" cy="${h * 0.3}" r="${s * 0.12}" fill="#CFCBC4"/><rect x="${w / 2 - s * 0.2}" y="${h * 0.42}" width="${s * 0.4}" height="${h * 0.4}" rx="${s * 0.1}" fill="#CFCBC4"/><rect x="${w / 2 - s * 0.3}" y="${h * 0.82}" width="${s * 0.6}" height="${h * 0.07}" rx="6" fill="#BDB8B0"/></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
};

export const photoBg = (p) => `url("${p.url}")`;
export const cover = (m) => (m.photos && m.photos.length ? photoBg(m.photos[0]) : art(m.ratio));

export const listModels = ({ q = '', cat = 'All', avail = 'any', material = 'All', cursor = 0, limit = 40 }) => {
  const qs = new URLSearchParams({ q, cat, avail, material, cursor: String(cursor), limit: String(limit) });
  return request(`/api/models?${qs.toString()}`);
};

export const getModel = (id) => request(`/api/models/${id}`);

export const addStock = (_u, mid, count) =>
  request(`/api/models/${mid}/pieces`, { method: 'POST', body: JSON.stringify({ count }) });

export const setStatus = (_u, mid, pid, status, soldPrice) =>
  request(`/api/models/${mid}/pieces/${pid}`, { method: 'PATCH', body: JSON.stringify({ status, soldPrice }) });

export const setMadeToOrder = (_u, mid, pid, on) =>
  request(`/api/models/${mid}/pieces/${pid}`, { method: 'PATCH', body: JSON.stringify({ madeToOrder: on }) });

export const prepareShare = async (ids) => {
  if (ids.length > 10) throw new Error('One share can hold at most 10 images');
  const models = await Promise.all(ids.map((id) => getModel(id)));
  const items = models.map((m) => ({
    id: m.id,
    name: m.name,
    size: m.size,
    price: m.price,
    label: labelFor(m),
    bg: cover(m),
  }));
  return { items, notReady: items.filter((i) => i.label.tone !== 'green').length };
};

export const logShare = (_u, ids) =>
  request('/api/share-log', { method: 'POST', body: JSON.stringify({ models: ids }) }).catch(() => {});

export const createModel = (_u, f) => {
  const fd = new FormData();
  fd.append('name', f.name || '');
  fd.append('category', f.category || 'Murti');
  fd.append('size', f.size || '');
  fd.append('material', f.material || 'Natural Marble');
  fd.append('price', String(f.price || 0));
  const dims = (f.photos || []).map((p) => ({ w: p.w, h: p.h }));
  fd.append('photoDims', JSON.stringify(dims));
  (f.photos || []).forEach((p, idx) => fd.append('photos', p.blob, `photo-${idx}.jpg`));
  return request('/api/models', { method: 'POST', body: fd });
};

export const updateModel = (_u, id, f) => {
  const fd = new FormData();
  fd.append('name', f.name || '');
  fd.append('category', f.category || 'Murti');
  fd.append('size', f.size || '');
  fd.append('material', f.material || 'Natural Marble');
  fd.append('price', String(f.price || 0));
  const existingIds = (f.photos || []).filter((p) => p.id).map((p) => p.id);
  const newPhotos = (f.photos || []).filter((p) => !p.id && p.blob);
  fd.append('keepPhotoIds', JSON.stringify(existingIds));
  fd.append('photoDims', JSON.stringify(newPhotos.map((p) => ({ w: p.w, h: p.h }))));
  newPhotos.forEach((p, idx) => fd.append('photos', p.blob, `photo-${idx}.jpg`));
  return request(`/api/models/${id}`, { method: 'PATCH', body: fd });
};

export const shareFiles = async (ids) => {
  const models = await Promise.all(ids.map((id) => getModel(id)));
  const out = [];
  for (const m of models) {
    if (!m.photos?.length) continue;
    const res = await fetch(m.photos[0].url);
    const blob = await res.blob();
    out.push(new File([blob], `${m.name}.jpg`, { type: blob.type || 'image/jpeg' }));
  }
  return out;
};
```

- [ ] **Step 2: Update `src/App.jsx` for async `getLog()` and `shareFiles(ids)`**

1. In `ProfileSheet`, load the log count asynchronously when the menu opens:
```jsx
const [logCount, setLogCount] = useState(0);
useEffect(() => {
  if (isOwner) api.getLog().then((items) => setLogCount(items.length)).catch(() => {});
}, [isOwner]);
```
Render `{logCount}` in the Activity log badge instead of `api.getLog().length`.

2. In `Basket.send`:
```jsx
const send = async () => {
  api.logShare(user, ids);
  const files = await api.shareFiles(ids);
  if (files.length && navigator.canShare && navigator.canShare({ files })) return navigator.share({ files, text: msg }).catch(() => { });
  if (navigator.share) return navigator.share({ text: msg }).catch(() => { });
  window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank');
};
```

3. In `ActivityLog`:
```jsx
const [entries, setEntries] = useState([]);
const [err, setErr] = useState('');
useEffect(() => {
  api.getLog().then((items) => setEntries([...items].reverse()), (e) => setErr(e.message));
}, []);
```

- [ ] **Step 3: Build & Run End-to-End Verification**

Run:
```powershell
npm test
npm run build
npm run dev:all
```
Verify in browser (`http://localhost:5173`):
1. Sign in as `owner / 111111`, confirm `Owner` role in Profile Grid sheet.
2. Create a new model with a photo, reload the browser page, confirm the model and photo load from PostgreSQL (`/api/photos/:id`).
3. Edit the model, add a piece, mark a piece Sold, and verify all changes persist in PostgreSQL (`psql -h localhost -p 5433 -U postgres -d stock_app -c "SELECT count(*) FROM models;"`) and appear in **Activity log**.

---

## Self-Review

- Covers deleting non-working PostgreSQL 18 folder (`Task 1, Step 2`) and connecting to the running PostgreSQL 16 server on port `5433` (`Task 1, Step 3`).
- Creates a normalized PostgreSQL schema (`users`, `sessions`, `models`, `model_photos`, `pieces`, `activity_log`) and seeds sample data (`Task 2`).
- Implements server-side PIN hashing + session tokens + Owner/Admin authorization (`Task 3`, `Task 4`).
- Wires Express + Vite proxy + real `src/api.js` client + `node:test` integration tests (`Task 5`, `Task 6`).
