import fs from 'node:fs';

const MARK = '-- photo previews (added by patch-i)';
const sql = [MARK, 'ALTER TABLE model_photos ADD COLUMN IF NOT EXISTS preview BYTEA;', ''].join('\n');

const previewRoute = [
  "router.get('/photos/:id/preview', requireAuthOrCookie, async (req, res, next) => {",
  "  try {",
  "    const id = Number(req.params.id);",
  "    const { rows } = await query('SELECT preview, data FROM model_photos WHERE id = $1', [id]);",
  "    if (!rows.length) return res.status(404).end();",
  "    let buf = rows[0].preview;",
  "    if (!buf) {",
  "      buf = await makePreview(rows[0].data);",
  "      await query('UPDATE model_photos SET preview = $1 WHERE id = $2', [buf, id]);",
  "    }",
  "    res.setHeader('Content-Type', 'image/jpeg');",
  "    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');",
  "    res.send(buf);",
  "  } catch (err) {",
  "    next(err);",
  "  }",
  "});",
  "",
  "router.get('/photos/:id', requireAuthOrCookie, async (req, res, next) => {",
].join('\n');

const pairs = [
  ["import multer from 'multer';", "import multer from 'multer';\nimport sharp from 'sharp';"],
  [
    "async function hydrateModels(modelRows) {",
    [
      "// A small copy (600 px, JPEG) for lists. Turning the picture upright and re-saving it also drops hidden data such as the location.",
      "const makePreview = (buf) =>",
      "  sharp(buf, { failOn: 'error' })",
      "    .rotate()",
      "    .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })",
      "    .jpeg({ quality: 78 })",
      "    .toBuffer();",
      "",
      "async function hydrateModels(modelRows) {",
    ].join('\n'),
  ],
  [
    "if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });",
    [
      "if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });",
      "    let previews;",
      "    try {",
      "      previews = await Promise.all(files.map((f) => makePreview(f.buffer)));",
      "    } catch {",
      "      return res.status(400).json({ error: 'A picture could not be read' });",
      "    }",
    ].join('\n'),
  ],
  ["mime_type, data)", "mime_type, data, preview)"],
  ["VALUES ($1, $2, $3, $4, $5, $6)", "VALUES ($1, $2, $3, $4, $5, $6, $7)"],
  ["kinds[i], files[i].buffer]", "kinds[i], files[i].buffer, previews[i]]"],
  ["router.get('/photos/:id', requireAuthOrCookie, async (req, res, next) => {", previewRoute],
  ["url: `/api/photos/${ph.id}`,", "url: `/api/photos/${ph.id}`,\n      previewUrl: `/api/photos/${ph.id}/preview`,"],
];

const read = (f) => { const t = fs.readFileSync(f, 'utf8'); return [t.replace(/\r\n/g, '\n'), t.includes('\r\n')]; };
let [schema, schemaCrlf] = read('server/schema.sql');
if (schema.includes(MARK)) console.log('skip  server/schema.sql (already done)');
else schema = schema.replace(/\s*$/, '\n\n') + sql;

let [models, modelsCrlf] = read('server/routes/models.js');
let failed = false;
for (const [from, to] of pairs) {
  if (models.includes(to)) { console.log('skip  (already done) ' + from.slice(0, 50)); continue; }
  const n = models.split(from).length - 1;
  if (n !== 1) {
    console.log('STOP  expected to find this once, found ' + n + ' times:\n      ' + from.slice(0, 90));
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
