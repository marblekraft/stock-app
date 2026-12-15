# Select Specific Photos to Share & Remove Model Photos Plan

**Goal:** Let users pick specific photo(s) from a model to share via WhatsApp, and let Owner/Admin remove (and optionally add) photos on an existing model.

---

## 1. Select Particular Image(s) from a Model to Share

- **Selection state (`src/App.jsx`)**:
  - Normalize `sel` items to `{ modelId, photoId }` (or `modelId` when selected from `Gallery` list, defaulting to cover photo `m.photos[0]?.id`).
  - On the [`Model`](file:///c:/Users/VRAJ/Downloads/wotk/stock-app/src/App.jsx#L237) screen:
    - Each photo in `.strip` gets a small `+` / `✓` toggle button so the user can pick 1 or more specific photos from that model (up to `MAX_IMAGES = 10`).
    - Tapping **Share** with specific photos picked sends those exact `{ modelId, photoId }` items to `Basket` (if none are specifically toggled, it defaults to the currently viewed/first photo).
- **`Basket` & `api.js`**:
  - `api.prepareShare(items)` and `api.shareFiles(items)` use the chosen `photoId` (falling back to `m.photos[0]` if `photoId` is omitted) so the exact selected photo(s) are previewed, downloaded, and shared to WhatsApp Business.

## 2. Remove (and Add) Photos on an Existing Model (Owner / Admin)

- **Backend (`server/routes/models.js`)**:
  - `DELETE /api/models/:id/photos/:photoId` (`requireAuth`, `requireOwnerOrAdmin`):
    - Deletes the row from `model_photos` where `id = $1 AND model_id = $2`.
    - Updates `models.ratio_w` / `ratio_h` to the new first remaining photo if any remain.
    - Logs `update_model` (`field: 'photo_removed'`) in `activity_log` and returns the updated model.
  - `POST /api/models/:id/photos` (`requireAuth`, `requireOwnerOrAdmin`, `multer`):
    - Appends new photos (up to 12 total per model), generates 360px `preview`, logs `update_model` (`field: 'photo_added'`), and returns the updated model.
- **Frontend (`src/api.js`, `src/staticStore.js`, `src/App.jsx`)**:
  - Add `api.removePhoto(user, modelId, photoId)` and `api.addPhotos(user, modelId, photos)`.
  - In `Model` → **Owner tools**, show the model's photos with a `✕` remove button on each thumbnail and a `+ Add photos` button (with loading state + `"Photo removed"` / `"Photos added"` toast).

## 3. Verification

- `node --test src/tests/staticStore.test.js`
- `npm run build`
- Push to `main` and redeploy to Vercel (`https://stock-app-smoky-pi.vercel.app`).
