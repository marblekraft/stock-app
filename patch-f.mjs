import fs from 'node:fs';

const MARK = '-- tracking columns (added by patch-f)';
const sql = [
  MARK,
  'ALTER TABLE pieces ADD COLUMN IF NOT EXISTS added_by INTEGER REFERENCES users(id);',
  'ALTER TABLE pieces ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ;',
  'ALTER TABLE pieces ADD COLUMN IF NOT EXISTS sold_by INTEGER REFERENCES users(id);',
  'ALTER TABLE pieces ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();',
  'ALTER TABLE models ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();',
  '',
  'CREATE OR REPLACE FUNCTION touch_model() RETURNS trigger AS $$',
  'BEGIN',
  '  UPDATE models SET updated_at = NOW() WHERE id = NEW.model_id;',
  '  RETURN NULL;',
  'END;',
  '$$ LANGUAGE plpgsql;',
  '',
  'DROP TRIGGER IF EXISTS pieces_touch_model ON pieces;',
  'CREATE TRIGGER pieces_touch_model AFTER INSERT OR UPDATE ON pieces',
  '  FOR EACH ROW EXECUTE FUNCTION touch_model();',
  'DROP TRIGGER IF EXISTS photos_touch_model ON model_photos;',
  'CREATE TRIGGER photos_touch_model AFTER INSERT OR UPDATE ON model_photos',
  '  FOR EACH ROW EXECUTE FUNCTION touch_model();',
  '',
].join('\n');

const pairs = [
  [
    "await client.query('INSERT INTO pieces (model_id, status, made_to_order) VALUES ($1, $2, $3)', [modelId, 'in_stock', false]);",
    "await client.query('INSERT INTO pieces (model_id, status, made_to_order, added_by) VALUES ($1, $2, $3, $4)', [modelId, 'in_stock', false, req.user.id]);",
  ],
  [
    "await client.query('UPDATE pieces SET status = $1, sold_price = $2 WHERE id = $3', [status, nextPrice, pieceId]);",
    [
      "await client.query(",
      "          `UPDATE pieces SET status = $1, sold_price = $2, status_changed_at = NOW(),",
      "             sold_at = CASE WHEN $1::text = 'sold' THEN NOW() ELSE NULL END,",
      "             sold_by = CASE WHEN $1::text = 'sold' THEN $4::int ELSE NULL END",
      "           WHERE id = $3`,",
      "          [status, nextPrice, pieceId, req.user.id]",
      "        );",
    ].join('\n'),
  ],
  [
    "await client.query('UPDATE models SET price = $1 WHERE id = $2', [Math.round(nextPrice), modelId]);",
    "await client.query('UPDATE models SET price = $1, updated_at = NOW() WHERE id = $2', [Math.round(nextPrice), modelId]);",
  ],
  [
    "await client.query('UPDATE models SET hidden = $1 WHERE id = $2', [nextHidden, modelId]);",
    "await client.query('UPDATE models SET hidden = $1, updated_at = NOW() WHERE id = $2', [nextHidden, modelId]);",
  ],
];

let failed = false;
const read = (f) => { const t = fs.readFileSync(f, 'utf8'); return [t.replace(/\r\n/g, '\n'), t.includes('\r\n')]; };

let [schema, schemaCrlf] = read('server/schema.sql');
if (schema.includes(MARK)) console.log('skip  server/schema.sql (already done)');
else schema = schema.replace(/\s*$/, '\n\n') + sql;

let [models, modelsCrlf] = read('server/routes/models.js');
for (const [from, to] of pairs) {
  if (models.includes(to)) { console.log('skip  models.js (already done)'); continue; }
  const n = models.split(from).length - 1;
  if (n !== 1) {
    console.log('STOP  models.js: expected to find this once, found ' + n + ' times:\n      ' + from.slice(0, 80));
    failed = true;
    continue;
  }
  models = models.replace(from, () => to);
}
if (failed) {
  console.log('\nNothing was changed. Send me the STOP lines above.');
  process.exit(1);
}
fs.writeFileSync('server/schema.sql', schemaCrlf ? schema.replace(/\n/g, '\r\n') : schema);
fs.writeFileSync('server/routes/models.js', modelsCrlf ? models.replace(/\n/g, '\r\n') : models);
console.log('ok    server/schema.sql\nok    server/routes/models.js\n\nAll edits applied.');
