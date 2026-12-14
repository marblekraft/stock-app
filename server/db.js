import pg from 'pg';

const { Pool } = pg;
const url = process.env.DATABASE_URL || '';
const isLocal = !url || /@(localhost|127\.0\.0\.1)(:|\/)/i.test(url);

export const pool = new Pool({
  connectionString: url,
  ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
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
