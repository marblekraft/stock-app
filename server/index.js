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
