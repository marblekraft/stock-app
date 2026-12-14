# Vercel Launch Design Spec (Shared Cloud PostgreSQL + Offline App Shell)

**Date:** 2026-12-14
**Status:** Updated & Approved for Shared Multi-Device Launch
**Scope:** Deploy the Marble Gallery app on Vercel with a shared Cloud PostgreSQL database (Neon / Supabase) via `api/index.js` serverless entry so models and photos uploaded on one phone are visible to every login across all devices, while keeping `VITE_SHOW_STOCK=false` and zero sample models or sample PINs in production.

---

## 1. Core Constraints & Non-Goals

- **Single codebase (no second branch)**:
  - `VITE_SHOW_STOCK=false` (default): hides stock counts, `+ Add stock`, piece statuses, `"Ready now"` / `"Past reference only"` labels, and the `Stock` log filter tab.
  - `VITE_STATIC_MODE=false` (default for shared multi-device Vercel launch): uses `/api/*` backed by PostgreSQL; `VITE_STATIC_MODE=true` remains available for offline-only single-device mode (`src/staticStore.js`).
- **No sample data or sample credentials in production**:
  - Zero pre-seeded sample models or `owner / 111111` / `ravi / 222222` logins on Vercel (`VERCEL=1` / `NODE_ENV=production` / `OWNER_USER` set).
  - Remove `"Development mock: owner / 111111 or ravi / 222222"` hint from `Login` in `src/App.jsx`.
- **No lockout**: Owner credentials are seeded from `OWNER_USER`, `OWNER_NAME`, `OWNER_PIN` (6-digit PIN), with a `GET /api/setup` + `POST /api/setup` first-run `"Create Owner Account"` fallback if `users` is empty.
- **No existing-model photo editing today**: Editing existing models covers `name`, `category`, `size`, `material`, `price`, and `hidden` (creating new models with up to 12 photos is supported).

---

## 2. Architecture & File Responsibilities

| File | Responsibility |
| --- | --- |
| `src/api.js` | Unified API facade: switches between HTTP `/api/*` (`VITE_STATIC_MODE !== 'true'`) and static local store (`src/staticStore.js`) when `VITE_STATIC_MODE === 'true'`. |
| `src/staticStore.js` | Browser-only persistence for static mode: IndexedDB (`stock-static-v1`) for models + JPEG `Blob` photos, `localStorage` for users, active session, and activity log. |
| `src/App.jsx` | Remove `"Development mock: ..."` hint in `Login`; support first-time Owner setup card if static mode has no configured Owner yet; keep `SHOW_STOCK` gallery/model/share behavior. |
| `public/sw.js` | Lightweight Service Worker caching the app shell (`index.html`, built JS/CSS assets, `manifest.webmanifest`) for offline launch. |
| `src/main.jsx` | Register `/sw.js` in production (`import.meta.env.PROD`). |
| `vercel.json` | SPA rewrite (`/(.*)` -> `/index.html`) so refreshes work cleanly on Vercel. |
| `.env.example` | Document `VITE_SHOW_STOCK`, `VITE_STATIC_MODE`, `VITE_OWNER_USER`, `VITE_OWNER_NAME`, `VITE_OWNER_PIN`. |

---

## 3. Credentials & Lockout Prevention

1. **Environment-configured Owner (Primary)**:
   - `VITE_OWNER_USER` (lowercase username, e.g. `vraj`)
   - `VITE_OWNER_NAME` (display name, defaults to `Owner`)
   - `VITE_OWNER_PIN` (6-digit numeric string)
   - On `ready` in `src/staticStore.js`, if both `VITE_OWNER_USER` and valid 6-digit `VITE_OWNER_PIN` are present and no users exist in `localStorage`, seed that Owner account with `roles: ['owner', 'admin']`, `active: true`.
   - If `VITE_OWNER_USER` / `VITE_OWNER_PIN` are updated later, ensure that Owner account exists in `localStorage` (syncing its PIN if it matches `VITE_OWNER_USER`) so changing Vercel env vars + redeploying never leaves stale credentials locked out.
2. **First-Run Setup Fallback (Safety Net)**:
   - If `VITE_STATIC_MODE === 'true'`, no env Owner is configured, and `localStorage` has zero users: `Login` renders a one-time **"Create Owner Account"** form (Name, Username, 6-digit PIN) that creates the initial `['owner', 'admin']` user and signs them in immediately.
3. **Additional Staff Users**:
   - Owner/Admin can add Sales accounts from **Menu → Users and roles** (stored in `localStorage` on that device).

---

## 4. Data Model & Offline Persistence (`src/staticStore.js`)

- **IndexedDB (`stock-static-v1`, object store `models`, keyPath `id`)**:
  - Record shape: `{ id, name, category, size, material, price, ratio: [w, h], hidden: false, createdAt, photos: [{ id, w, h, blob }] }`.
  - On load (`ready`), hydrate `url: URL.createObjectURL(p.blob)` for each photo so `api.cover(m)`, `api.photoBg(p)`, and `api.shareFiles(ids)` work offline.
- **`localStorage` keys**:
  - `stock.static.users.v1`: `[{ username, name, pin, roles, active }]`
  - `stock.session`: `{ user, expires }` (12-hour session)
  - `stock.static.log.v1`: `[{ id, at, by, action, detail }]` (capped at last 500 entries)
- **Offline App Shell (`public/sw.js`)**:
  - Cache-first for static built assets (`/assets/*`, `/manifest.webmanifest`), network-first with cache fallback for navigation (`/` / `index.html`).
  - Never caches `/api/*` requests.

---

## 5. Verification Checklist (Acceptance Criteria)

1. `npm run build` succeeds with `VITE_STATIC_MODE=true` and `VITE_SHOW_STOCK=false`.
2. Opening the built preview (`npm run preview`):
   - `Login` shows **no** sample PIN hint; `owner / 111111` and `ravi / 222222` are rejected.
   - Logging in with configured Owner credentials works; gallery starts with **0 models** (no sample models).
   - Creating a new model with a photo saves to IndexedDB, displays in **Gallery**, and survives a full page reload (`F5`).
   - Editing `name`, `category`, `size`, `material`, `price`, and `hidden` persists across reload.
   - Selecting models and opening **Share** shows no stock counts or `"Ready now"` labels, and triggers Web Share / WhatsApp link cleanly.
   - Toggling browser DevTools to **Offline** and reloading still opens the app shell and displays saved models/photos.
3. `server/` files remain unchanged (`git` / diff check shows zero edits under `server/`).
