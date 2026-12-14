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
  const envUser = String(process.env.OWNER_USER || '').trim().toLowerCase();
  const envPin = String(process.env.OWNER_PIN || '').trim();
  const envName = String(process.env.OWNER_NAME || 'Owner').trim() || 'Owner';
  const hasEnvOwner = Boolean(envUser && /^\d{6}$/.test(envPin));
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const seedSamples = process.env.SEED_SAMPLE_DATA === 'true' || (!isProd && !hasEnvOwner);

  await withTransaction(async (client) => {
    if (hasEnvOwner) {
      await client.query(
        `INSERT INTO users (username, name, pin_hash, roles, active)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (username) DO UPDATE
           SET name = EXCLUDED.name,
               pin_hash = EXCLUDED.pin_hash,
               roles = ARRAY['owner', 'admin']::text[],
               active = TRUE`,
        [envUser, envName, hashPin(envPin), ['owner', 'admin']]
      );
    }

    if (!seedSamples) return;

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
