import { staticStore } from './staticStore';

const has = (u, ...r) => Boolean(u?.roles?.some((x) => r.includes(x)));

// Toggle stock counts, piece statuses, and availability labels with one setting.
export const SHOW_STOCK = import.meta.env.VITE_SHOW_STOCK === 'true';
export const STATIC_MODE = import.meta.env.VITE_STATIC_MODE === 'true';

// Who can do what. The server checks this on every action.
export const can = {
  setMadeToOrder: (u) => has(u, 'owner', 'admin'),
  changeSold: (u) => has(u, 'owner', 'admin'),
  createModel: (u) => has(u, 'owner', 'admin'),
  editModels: (u) => has(u, 'owner', 'admin'),
  viewLog: (u) => has(u, 'owner', 'admin'),
  manageUsers: (u) => has(u, 'admin'),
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

export const session = STATIC_MODE
  ? staticStore.session
  : {
      get() {
        return readStored()?.user || null;
      },
    };

export const roleText = (u) => u.roles.map((r) => r[0].toUpperCase() + r.slice(1)).join(' + ');
export const sessionExpiry = STATIC_MODE ? staticStore.sessionExpiry : () => readStored()?.expires || 0;

let serverNeedsSetup = false;
export const needsSetup = () => (STATIC_MODE ? staticStore.needsSetup() : serverNeedsSetup);
export const setupOwner = STATIC_MODE
  ? staticStore.setupOwner
  : async ({ name, username, pin }) => {
      if (!String(name || '').trim() || !String(username || '').trim()) throw new Error('Enter a name and username');
      if (!/^\d{6}$/.test(String(pin || ''))) throw new Error('The PIN must be 6 digits');
      const { token, expiresAt, user } = await request('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ name, username, pin }),
      });
      serverNeedsSetup = false;
      localStorage.setItem(KEY, JSON.stringify({ token, expires: expiresAt, user }));
      return user;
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

export const ready = STATIC_MODE
  ? staticStore.ready
  : (async () => {
      const stored = readStored();
      if (stored) {
        try {
          const { user } = await request('/api/me');
          localStorage.setItem(KEY, JSON.stringify({ ...stored, user }));
          return;
        } catch {
          localStorage.removeItem(KEY);
        }
      }
      try {
        const res = await request('/api/setup');
        serverNeedsSetup = Boolean(res.needsSetup);
      } catch {
        serverNeedsSetup = false;
      }
    })();

export const login = STATIC_MODE
  ? staticStore.login
  : async (username, pin) => {
      if (!/^\d{6}$/.test(pin)) throw new Error('The PIN must be 6 digits');
      const { token, expiresAt, user } = await request('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, pin }),
      });
      localStorage.setItem(KEY, JSON.stringify({ token, expires: expiresAt, user }));
      return user;
    };

export const logout = STATIC_MODE
  ? staticStore.logout
  : () => {
      const stored = readStored();
      localStorage.removeItem(KEY);
      if (stored?.token) {
        fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${stored.token}` } }).catch(() => {});
      }
    };

// ---- activity log ----
export const getLog = STATIC_MODE
  ? staticStore.getLog
  : async () => {
      const { items } = await request('/api/log');
      return items;
    };

// Counts are always worked out from the pieces, never stored.
export const counts = (m) => ({
  in_stock: m.pieces.filter((p) => p.status === 'in_stock').length,
  reserved: m.pieces.filter((p) => p.status === 'reserved').length,
  sold: m.pieces.filter((p) => p.status === 'sold').length,
});

// Share label for a model (Technical Plan, section 6).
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

// Placeholder photo: the same picture is cropped in the grid and shown whole in the viewer.
export const art = ([rw, rh]) => {
  const w = rw * 100, h = rh * 100, s = Math.min(w, h);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#ECEAE6"/><circle cx="${w / 2}" cy="${h * 0.3}" r="${s * 0.12}" fill="#CFCBC4"/><rect x="${w / 2 - s * 0.2}" y="${h * 0.42}" width="${s * 0.4}" height="${h * 0.4}" rx="${s * 0.1}" fill="#CFCBC4"/><rect x="${w / 2 - s * 0.3}" y="${h * 0.82}" width="${s * 0.6}" height="${h * 0.07}" rx="6" fill="#BDB8B0"/></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
};

export const photoBg = (p) => `url("${p.url}")`;
export const cover = (m) => (m.photos && m.photos.length ? photoBg(m.photos[0]) : art(m.ratio));
export const photoUrl = (p) => p?.url || '';
export const photoPreviewUrl = (p) => p?.previewUrl || photoUrl(p);
export const coverPhoto = (m) => m.photos?.[0] || null;

// ---- reading ----
export const listModels = STATIC_MODE
  ? staticStore.listModels
  : ({ q = '', cat = 'All', avail = 'any', cursor = 0, limit = 40, showHidden = false }) => {
      const qs = new URLSearchParams({
        q,
        cat,
        avail,
        cursor: String(cursor),
        limit: String(limit),
        showHidden: String(Boolean(showHidden)),
      });
      return request(`/api/models?${qs.toString()}`);
    };

export const getModel = STATIC_MODE ? staticStore.getModel : (id) => request(`/api/models/${id}`);
export const undoModelAction = STATIC_MODE
  ? staticStore.undoModelAction
  : (_u, token) => request(`/api/models/undo/${token}`, { method: 'POST' });
export const listPendingModelUndo = STATIC_MODE
  ? staticStore.listPendingUndo
  : async () => {
      const { items } = await request('/api/models/undo');
      return items.map((item) => ({
        id: item.id,
        modelId: item.model_id,
        action: item.action,
        modelName: item.model_name,
        expiresAt: new Date(item.expires_at).getTime(),
      }));
    };
export const deleteModel = STATIC_MODE
  ? staticStore.deleteModel
  : (_u, id) => request(`/api/models/${id}`, { method: 'DELETE' });

// ---- changing ----
export const addStock = STATIC_MODE
  ? staticStore.addStock
  : (_u, mid, count) =>
      request(`/api/models/${mid}/pieces`, { method: 'POST', body: JSON.stringify({ count }) });

export const setStatus = STATIC_MODE
  ? staticStore.setStatus
  : (_u, mid, pid, status, soldPrice) =>
      request(`/api/models/${mid}/pieces/${pid}`, { method: 'PATCH', body: JSON.stringify({ status, soldPrice }) });

export const setMadeToOrder = STATIC_MODE
  ? staticStore.setMadeToOrder
  : (_u, mid, pid, on) =>
      request(`/api/models/${mid}/pieces/${pid}`, { method: 'PATCH', body: JSON.stringify({ madeToOrder: on }) });

// ---- sharing (one share holds at most 10 images) ----
const normSel = (entry) => (typeof entry === 'object' ? entry : { modelId: entry, photoId: null });

export const prepareShare = async (entries) => {
  if (entries.length > 10) throw new Error('One share can hold at most 10 images');
  const norm = entries.map(normSel);
  const uniqueIds = [...new Set(norm.map((e) => e.modelId))];
  const fetched = await Promise.all(uniqueIds.map((id) => getModel(id)));
  const byId = new Map(fetched.map((m) => [m.id, m]));
  const items = norm.map((e) => {
    const m = byId.get(e.modelId);
    const photo = (e.photoId && m.photos?.find((p) => p.id === e.photoId)) || m.photos?.[0] || null;
    return {
      key: `${m.id}:${photo?.id || 'cover'}`,
      id: m.id,
      modelId: m.id,
      photoId: photo?.id || null,
      name: m.name,
      size: m.size,
      price: m.price,
      label: labelFor(m),
      bg: photo ? photoBg(photo) : art(m.ratio),
      imageUrl: photo ? photoPreviewUrl(photo) : '',
      w: photo?.w || m.ratio[0],
      h: photo?.h || m.ratio[1],
    };
  });
  return { items, notReady: items.filter((i) => i.label.tone !== 'green').length };
};

export const logShare = STATIC_MODE
  ? staticStore.logShare
  : (_u, ids) =>
      request('/api/share-log', { method: 'POST', body: JSON.stringify({ models: ids }) }).catch(() => {});

// ---- creating models (Owner or Admin) ----
const photoFilename = (photo, index) => {
  if (photo.fileName || photo.blob.name) return photo.fileName || photo.blob.name;
  const extension = photo.blob.type === 'image/webp' ? 'webp' : photo.blob.type === 'image/png' ? 'png' : 'jpg';
  return `photo-${index}.${extension}`;
};

export const createModel = STATIC_MODE
  ? staticStore.createModel
  : (_u, f) => {
      const fd = new FormData();
      fd.append('name', f.name || '');
      fd.append('category', f.category ?? 'Murti');
      fd.append('size', f.size || '');
      fd.append('material', f.material || 'Natural Marble');
      if (f.price !== null && f.price !== undefined && String(f.price).trim() !== '') {
        fd.append('price', String(f.price));
      }
      (f.photos || []).forEach((p, idx) => fd.append('photos', p.blob, photoFilename(p, idx)));
      return request('/api/models', { method: 'POST', body: fd });
    };

// The main photo of each chosen model, ready for the phone's share menu.
export const shareFiles = STATIC_MODE
  ? staticStore.shareFiles
  : async (entries) => {
      const norm = entries.map(normSel);
      const uniqueIds = [...new Set(norm.map((e) => e.modelId))];
      const fetched = await Promise.all(uniqueIds.map((id) => getModel(id)));
      const byId = new Map(fetched.map((m) => [m.id, m]));
      const out = [];
      for (const e of norm) {
        const m = byId.get(e.modelId);
        const photo = (e.photoId && m?.photos?.find((p) => p.id === e.photoId)) || m?.photos?.[0];
        if (!photo?.url) continue;
        const res = await fetch(photo.url);
        if (!res.ok) continue;
        const blob = await res.blob();
        const type = blob.type || 'image/jpeg';
        const extension = type === 'image/webp' ? 'webp' : 'jpg';
        out.push(new File([blob], `${m.name}.${extension}`, { type }));
      }
      return out;
    };

// ---- editing models (Owner or Admin) ----
export const updateModel = STATIC_MODE
  ? staticStore.updateModel
  : (_u, mid, f) =>
      request(`/api/models/${mid}`, { method: 'PATCH', body: JSON.stringify(f) });

export const addPhotos = STATIC_MODE
  ? staticStore.addPhotos
  : (_u, mid, photos) => {
      const fd = new FormData();
      (photos || []).forEach((p, idx) => fd.append('photos', p.blob, photoFilename(p, idx)));
      return request(`/api/models/${mid}/photos`, { method: 'POST', body: fd });
    };

export const removePhoto = STATIC_MODE
  ? staticStore.removePhoto
  : (_u, mid, photoId) =>
      request(`/api/models/${mid}/photos/${photoId}`, { method: 'DELETE' });

// ---- users and roles (Admin) ----
export const listUsers = STATIC_MODE
  ? staticStore.listUsers
  : async () => {
      const { items } = await request('/api/users');
      return items;
    };

export const addUser = STATIC_MODE
  ? staticStore.addUser
  : (_u, f) =>
      request('/api/users', { method: 'POST', body: JSON.stringify(f) });

export const setActive = STATIC_MODE
  ? staticStore.setActive
  : (_u, username, active) =>
      request(`/api/users/${encodeURIComponent(username)}/active`, {
        method: 'PATCH',
        body: JSON.stringify({ active }),
      });

export const setRoles = STATIC_MODE
  ? staticStore.setRoles
  : (_u, username, roles) =>
      request(`/api/users/${encodeURIComponent(username)}/roles`, {
        method: 'PATCH',
        body: JSON.stringify({ roles }),
      });

export const resetPin = STATIC_MODE
  ? staticStore.resetPin
  : (_u, username, pin) =>
      request(`/api/users/${encodeURIComponent(username)}/pin`, {
        method: 'PATCH',
        body: JSON.stringify({ pin }),
      });
