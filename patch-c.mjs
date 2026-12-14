import fs from 'node:fs';

const file = 'server/routes/models.js';
const pairs = [
  [
    "if (!(count >= 1 && count <= 50))",
    "if (!(Number.isInteger(count) && count >= 1 && count <= 50))",
  ],
  [
    "const p = rows[0];",
    [
      "const p = rows[0];",
      "      if (status !== undefined && !['in_stock', 'reserved', 'sold'].includes(status)) {",
      "        const err = new Error('Status must be in_stock, reserved or sold');",
      "        err.status = 400;",
      "        throw err;",
      "      }",
    ].join('\n'),
  ],
  [
    "if (!name) return res.status(400).json({ error: 'Enter a name' });",
    [
      "if (!name) return res.status(400).json({ error: 'Enter a name' });",
      "    if (!['Murti', 'Mandir'].includes(category)) return res.status(400).json({ error: 'Category must be Murti or Mandir' });",
      "    if (!['Natural Marble', 'Marble Dust'].includes(material)) return res.status(400).json({ error: 'Material must be Natural Marble or Marble Dust' });",
    ].join('\n'),
  ],
  [
    "const dims = JSON.parse(req.body?.photoDims || '[]');",
    "let dims = [];\n    try { dims = JSON.parse(req.body?.photoDims || '[]'); } catch { return res.status(400).json({ error: 'Invalid photo sizes' }); }",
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
    console.log('STOP  expected to find this once, found ' + n + ' times:\n      ' + from);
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
