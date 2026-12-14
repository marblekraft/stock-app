import 'dotenv/config';
import { ensureSchema, seedIfEmpty } from '../server/seed.js';
import { createApp } from '../server/app.js';

let initPromise;
function initOnce() {
  if (!initPromise) {
    initPromise = ensureSchema().then(() => seedIfEmpty());
  }
  return initPromise;
}

const app = createApp();

export default async function handler(req, res) {
  try {
    await initOnce();
    return app(req, res);
  } catch (err) {
    initPromise = null;
    console.error(err);
    return res.status(500).json({ error: 'Database initialization failed' });
  }
}
