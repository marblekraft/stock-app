import fs from 'node:fs';

const file = 'server/routes/models.js';
const pairs = [
  [
    "async function hydrateModels(modelRows) {",
    [
      "// Looks at the first bytes of a file to see what it really is (the browser's label can be faked).",
      "const pictureType = (b) => {",
      "  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';",
      "  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';",
      "  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';",
      "  return null;",
      "};",
      "",
      "async function hydrateModels(modelRows) {",
    ].join('\n'),
  ],
  [
    "if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });",
    [
      "if (!files.length) return res.status(400).json({ error: 'Add at least one photo' });",
      "    const kinds = files.map((f) => pictureType(f.buffer));",
      "    if (kinds.some((k) => !k)) return res.status(400).json({ error: 'Only JPEG, PNG or WebP pictures are accepted' });",
    ].join('\n'),
  ],
  [
    "files[i].mimetype || 'image/jpeg'",
    "kinds[i]",
  ],
  [
    "const { price, hidden } = req.body || {};",
    "const { price, hidden, name, size, category, material } = req.body || {};",
  ],
  [
    "SELECT id, name, price, hidden FROM models WHERE id = $1",
    "SELECT id, name, size, category, material, price, hidden FROM models WHERE id = $1",
  ],
  [
    "if (price !== undefined) {",
    [
      "const edits = [];",
      "      const bad = (msg) => { const err = new Error(msg); err.status = 400; throw err; };",
      "      if (name !== undefined) {",
      "        const v = String(name).trim();",
      "        if (!v || v.length > 80) bad('Enter a name (up to 80 characters)');",
      "        edits.push(['name', v]);",
      "      }",
      "      if (size !== undefined) {",
      "        const v = String(size).trim();",
      "        if (!v || v.length > 40) bad('Enter a size');",
      "        edits.push(['size', v]);",
      "      }",
      "      if (category !== undefined) {",
      "        if (!['Murti', 'Mandir'].includes(category)) bad('Category must be Murti or Mandir');",
      "        edits.push(['category', category]);",
      "      }",
      "      if (material !== undefined) {",
      "        if (!['Natural Marble', 'Marble Dust'].includes(material)) bad('Material must be Natural Marble or Marble Dust');",
      "        if (material === 'Marble Dust') {",
      "          const mto = await client.query('SELECT 1 FROM pieces WHERE model_id = $1 AND made_to_order LIMIT 1', [modelId]);",
      "          if (mto.rows.length) bad('Switch off made-to-order on every piece before changing to Marble Dust');",
      "        }",
      "        edits.push(['material', material]);",
      "      }",
      "      for (const [field, value] of edits) {",
      "        if (value === m[field]) continue;",
      "        await client.query(`UPDATE models SET ${field} = $1, updated_at = NOW() WHERE id = $2`, [value, modelId]);",
      "        await recordActivity(client, req.user, 'update_model', { model: m.name, field, from: m[field], to: value });",
      "      }",
      "",
      "      if (price !== undefined) {",
    ].join('\n'),
  ],
];

let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');
let failed = false;
for (const [from, to] of pairs) {
  if (text.includes(to)) { console.log('skip  (already done) ' + from.slice(0, 50)); continue; }
  const n = text.split(from).length - 1;
  if (n !== 1) {
    console.log('STOP  expected to find this once, found ' + n + ' times:\n      ' + from.slice(0, 90));
    failed = true;
    continue;
  }
  text = text.replace(from, () => to);
}
if (failed) {
  console.log('\nNothing was changed. Send me the STOP lines above.');
  process.exit(1);
}
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file + '\n\nAll edits applied.');
