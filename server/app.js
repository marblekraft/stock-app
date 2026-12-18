import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.js';
import modelRoutes from './routes/models.js';
import logRoutes from './routes/log.js';
import userRoutes from './routes/users.js';
import { storageOrigin } from './storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');

export function createApp() {
  const app = express();
  const storageUrl = storageOrigin();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'script-src': ["'self'", "'wasm-unsafe-eval'"],
          'worker-src': ["'self'", 'blob:'],
          'img-src': ["'self'", 'data:', 'blob:', ...(storageUrl ? [storageUrl] : [])],
          'connect-src': ["'self'", ...(storageUrl ? [storageUrl] : [])],
          'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,
        },
      },
    })
  );
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    const out = { ok: true };
    if (process.env.NODE_ENV !== 'production') {
      try { out.db = new URL(process.env.DATABASE_URL).pathname.slice(1); } catch { /* not shown */ }
    }
    res.json(out);
  });
  app.use('/api', authRoutes);
  app.use('/api', modelRoutes);
  app.use('/api', logRoutes);
  app.use('/api', userRoutes);

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    let status = err.status || 500;
    let message = err.message || 'Something went wrong';
    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request could not be read'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; }
    if (String(err.code || '').startsWith('LIMIT_')) { status = 400; message = 'The photos are too large or too many'; }
    if (status >= 500) { console.error(err); message = 'Something went wrong'; }
    res.status(status).json({ error: message });
  });

  return app;
}
