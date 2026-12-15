import pg from 'pg';

const { Pool } = pg;
const url = process.env.DATABASE_URL || '';
const isLocal = !url || /@(localhost|127\.0\.0\.1)(:|\/)/i.test(url);

export const pool = new Pool({
  connectionString: url,
  max: isLocal ? 10 : 2,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
  ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
});

// The database may close an idle connection (for example "terminating connection due to administrator command").
// Without this listener Node treats that as an uncaught error and the request fails.
pool.on('error', (err) => {
  console.error('Idle database connection closed:', err.code || err.message);
});

const transient = (e) => Boolean(e) && (e.code === '57P01' || e.code === 'ECONNRESET' || /terminat|reset/i.test(e.message || ''));

// A read is tried once more if its connection was closed under it. A write is never repeated.
export const query = async (text, params) => {
  try {
    return await pool.query(text, params);
  } catch (err) {
    if (transient(err) && /^\s*select\b/i.test(text)) return pool.query(text, params);
    throw err;
  }
};

export async function withTransaction(fn) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      broken = rollbackErr; // the connection is dead: drop it instead of reusing it
    }
    throw err;
  } finally {
    client.release(broken);
  }
}
