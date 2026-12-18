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
  const undoActions = new Map();
  const MODEL_UNDO_MS = 20_000;

  const expireUndo = (id) => {
    const pending = undoActions.get(id);
    if (pending?.action === 'delete') {
      models = models.filter((m) => m.id !== pending.modelId);
      openDb().then((db) => {
        if (db) db.transaction('models', 'readwrite').objectStore('models').delete(pending.modelId);
      }).catch((err) => console.error('Could not finalize model deletion:', err));
    }
    undoActions.delete(id);
    openDb().then((db) => {
      if (db) db.transaction('undo', 'readwrite').objectStore('undo').delete(id);
    }).catch((err) => console.error('Could not clear expired Undo action:', err));
  };

  const scheduleUndo = (id, expiresAt) => {
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = setTimeout(() => expireUndo(id), delay);
    timer.unref?.();
  };

  const makeUndo = (modelId, action, payload) => {
    const id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const createdAt = Date.now();
    const pending = { id, modelId, action, payload, createdAt, expiresAt: createdAt + MODEL_UNDO_MS };
    undoActions.set(id, pending);
    scheduleUndo(id, pending.expiresAt);
    openDb().then((db) => {
      if (db) db.transaction('undo', 'readwrite').objectStore('undo').put(pending);
    }).catch((err) => console.error('Could not persist model Undo action:', err));
    return id;
  };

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
      const req = idbFactory.open(IDB_NAME, 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('models')) {
          req.result.createObjectStore('models', { keyPath: 'id' });
        }
        if (!req.result.objectStoreNames.contains('undo')) {
          req.result.createObjectStore('undo', { keyPath: 'id' });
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
      if (!db) return { rows: [], undoRows: [] };
      return new Promise((resolve, reject) => {
        const tx = db.transaction(['models', 'undo']);
        const modelsRequest = tx.objectStore('models').getAll();
        const undoRequest = tx.objectStore('undo').getAll();
        tx.oncomplete = () => resolve({ rows: modelsRequest.result || [], undoRows: undoRequest.result || [] });
        tx.onerror = () => reject(tx.error);
      });
    })
    .then(({ rows, undoRows }) => {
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
      undoRows.sort((a, b) => (a.createdAt || a.expiresAt) - (b.createdAt || b.expiresAt));
      undoRows.forEach((action) => {
        if (action.expiresAt <= Date.now()) {
          undoActions.set(action.id, action);
          expireUndo(action.id);
        } else {
          undoActions.set(action.id, action);
          scheduleUndo(action.id, action.expiresAt);
        }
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
        const okCat = cat === 'All' || (cat === 'Other'
          ? !['Murti', 'Mandir', 'Tulsi Pot'].includes(m.category)
          : cat === m.category);
        const okAvail = avail === 'any' || (avail === 'in_stock' && inStock > 0) || (avail === 'past' && inStock === 0);
        return !m.deleted && (showHidden || !m.hidden) && okCat && okAvail && m.name.toLowerCase().includes(s);
      });
    const end = cursor + limit;
    return { total: filtered.length, items: filtered.slice(cursor, end), next: end < filtered.length ? end : null };
  };

  const getModel = async (id) => {
    const m = models.find((x) => x.id === Number(id) && !x.deleted);
    if (!m) throw new Error('Model not found');
    return m;
  };

  const createModel = async (u, f) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can create models');
    if (!String(f.name || '').trim()) throw new Error('Enter a name');
    const category = String(f.category ?? 'Murti').trim();
    if (!category || category.length > 40) throw new Error('Enter a category name (up to 40 characters)');
    const size = String(f.size || '').trim();
    if (!size && category === 'Murti') throw new Error('Enter a size');
    const rawPrice = f.price === undefined || f.price === null || String(f.price).trim() === '' ? null : Number(f.price);
    if (rawPrice !== null && !(rawPrice > 0)) throw new Error('Price must be greater than 0');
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
      category,
      size,
      material: f.material,
      price: rawPrice !== null ? Math.round(rawPrice) : null,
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
    const m = models.find((x) => x.id === Number(mid) && !x.deleted);
    if (!m) throw new Error('Model not found');

    const nextCategory = f.category === undefined ? m.category : String(f.category ?? '').trim();
    if (!nextCategory || nextCategory.length > 40) throw new Error('Enter a category name (up to 40 characters)');
    const nextSize = f.size === undefined ? m.size : String(f.size).trim();
    if (!nextSize && nextCategory === 'Murti') throw new Error('Enter a size');

    const before = {};
    const after = {};
    const fields = ['name', 'size', 'category', 'material'];
    for (const k of fields) {
      if (f[k] !== undefined) {
        const val = String(f[k]).trim();
        if (!val && (k !== 'size' || nextCategory === 'Murti')) throw new Error(`Enter a ${k}`);
        if (val !== m[k]) {
          before[k] = m[k];
          after[k] = val;
          note(u, 'update_model', { model: m.name, field: k, from: m[k], to: val });
          m[k] = val;
        }
      }
    }
    if (f.price !== undefined) {
      const rawPrice = f.price === null || String(f.price).trim() === '' ? null : Number(f.price);
      if (rawPrice !== null && !(rawPrice > 0)) throw new Error('Price must be greater than 0');
      const nextPrice = rawPrice !== null ? Math.round(rawPrice) : null;
      if (nextPrice !== m.price) {
        before.price = m.price;
        after.price = nextPrice;
        note(u, 'update_model', { model: m.name, field: 'price', from: m.price, to: nextPrice });
        m.price = nextPrice;
      }
    }
    if (f.hidden !== undefined) {
      const nextHidden = Boolean(f.hidden);
      if (nextHidden !== Boolean(m.hidden)) {
        before.hidden = Boolean(m.hidden);
        after.hidden = nextHidden;
        note(u, 'update_model', { model: m.name, field: 'hidden', from: Boolean(m.hidden), to: nextHidden });
        m.hidden = nextHidden;
      }
    }
    persistModel(m);
    return { model: m, undoToken: Object.keys(before).length ? makeUndo(m.id, 'update', { before, after }) : null };
  };

  const addPhotos = async (u, mid, newPhotos) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can edit models');
    const m = await getModel(mid);
    const slots = 12 - (m.photos?.length || 0);
    if (slots <= 0) throw new Error('Maximum 12 photos per model');
    const added = (newPhotos || []).slice(0, slots).map((p) => ({
      id: seq++,
      blob: p.blob,
      w: p.w,
      h: p.h,
      url: p.url || (p.blob && typeof URL !== 'undefined' ? URL.createObjectURL(p.blob) : ''),
    }));
    m.photos = [...(m.photos || []), ...added];
    if (m.photos.length) m.ratio = [m.photos[0].w, m.photos[0].h];
    note(u, 'update_model', { model: m.name, field: 'photo_added', from: m.photos.length - added.length, to: m.photos.length });
    persistModel(m);
    return { model: m, undoToken: makeUndo(m.id, 'photo_add', added.map((p) => p.id)) };
  };

  const removePhoto = async (u, mid, photoId) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can edit models');
    const m = await getModel(mid);
    const removed = (m.photos || []).find((p) => p.id === Number(photoId));
    if (!removed) throw new Error('Photo not found');
    const beforeRatio = [...m.ratio];
    m.photos = (m.photos || []).filter((p) => p.id !== Number(photoId));
    if (m.photos.length) m.ratio = [m.photos[0].w, m.photos[0].h];
    note(u, 'update_model', { model: m.name, field: 'photo_removed', from: photoId, to: null });
    persistModel(m);
    return { model: m, undoToken: makeUndo(m.id, 'photo_remove', { photo: removed, ratio: beforeRatio }) };
  };

  const deleteModel = async (u, mid) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can delete models');
    const m = await getModel(mid);
    m.deleted = true;
    note(u, 'delete_model', { model: m.name });
    persistModel(m);
    return { deleted: true, undoToken: makeUndo(m.id, 'delete', {}) };
  };

  const undoModelAction = async (u, token) => {
    if (!has(u, 'owner', 'admin')) throw new Error('Only the Owner or Admin can undo model changes');
    const pending = undoActions.get(token);
    if (!pending || pending.expiresAt <= Date.now()) {
      expireUndo(token);
      throw new Error('The Undo period has expired');
    }
    let pastTarget = false;
    for (const [id, action] of undoActions) {
      if (id === token) {
        pastTarget = true;
        continue;
      }
      if (pastTarget && action.modelId === pending.modelId && action.expiresAt > Date.now()) {
        throw new Error('Undo the latest change to this model first');
      }
    }
    const m = models.find((x) => x.id === pending.modelId);
    if (!m) throw new Error('Model no longer exists');
    if (pending.action === 'update') {
      for (const [field, value] of Object.entries(pending.payload.before)) {
        if (m[field] === pending.payload.after[field]) m[field] = value;
      }
    }
    if (pending.action === 'photo_add') m.photos = m.photos.filter((p) => !pending.payload.includes(p.id));
    if (pending.action === 'photo_remove') {
      const photo = pending.payload.photo;
      m.photos.push({
        ...photo,
        url: photo.blob && typeof URL !== 'undefined' && URL.createObjectURL
          ? URL.createObjectURL(photo.blob)
          : photo.url,
      });
      m.photos.sort((a, b) => a.id - b.id);
      m.ratio = pending.payload.ratio;
    }
    if (pending.action === 'delete') m.deleted = false;
    undoActions.delete(token);
    openDb().then((db) => {
      if (db) db.transaction('undo', 'readwrite').objectStore('undo').delete(token);
    }).catch((err) => console.error('Could not clear undone model action:', err));
    note(u, 'undo_model_action', { model: m.name, action: pending.action });
    persistModel(m);
    return { model: m, undone: true };
  };

  const listPendingUndo = async (u) => {
    if (!has(u, 'owner', 'admin')) return [];
    return [...undoActions.values()]
      .filter((action) => action.expiresAt > Date.now())
      .map(({ id, modelId, action, expiresAt }) => ({ id, modelId, action, expiresAt }));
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

  const shareFiles = async (items) =>
    items
      .map((entry) => {
        const modelId = typeof entry === 'object' ? entry.modelId : entry;
        const photoId = typeof entry === 'object' ? entry.photoId : null;
        const m = models.find((x) => x.id === modelId);
        if (!m?.photos?.length) return null;
        const p = (photoId && m.photos.find((ph) => ph.id === photoId)) || m.photos[0];
        return p?.blob ? { name: m.name, blob: p.blob } : null;
      })
      .filter(Boolean)
      .map((x) => new File([x.blob], `${x.name}.jpg`, { type: x.blob.type || 'image/jpeg' }));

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
    deleteModel,
    undoModelAction,
    listPendingUndo,
    addPhotos,
    removePhoto,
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
