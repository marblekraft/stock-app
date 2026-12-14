import fs from 'node:fs';

const edits = {
  'server/app.js': [
    [
      "app.get('/api/health', (_req, res) => res.json({ ok: true }));",
      [
        "app.get('/api/health', (_req, res) => {",
        "    const out = { ok: true };",
        "    if (process.env.NODE_ENV !== 'production') {",
        "      try { out.db = new URL(process.env.DATABASE_URL).pathname.slice(1); } catch { /* not shown */ }",
        "    }",
        "    res.json(out);",
        "  });",
      ].join('\n'),
    ],
  ],
  'server/tests/doubts.mjs': [
    [
      "if (!health) die('Could not reach ' + BASE + '/api/health. Start the server first (window A in my steps).');",
      [
        "if (!health) die('Could not reach ' + BASE + '/api/health. Start the server first (window A in my steps).');",
        "const hj = await health.json().catch(() => ({}));",
        "if (hj.db !== dbName) {",
        "  die('Safety stop: the server at ' + BASE + ' says it uses the database \"' + (hj.db || 'unknown') + '\", but these tests are set up for \"' + dbName + '\".\\nNothing was changed. Check the port number (the test server is on 3002) and restart window A with the steps I gave you.');",
        "}",
      ].join('\n'),
    ],
  ],
};

let failed = false;
const out = [];
for (const [file, pairs] of Object.entries(edits)) {
  let text = fs.readFileSync(file, 'utf8');
  const crlf = text.includes('\r\n');
  text = text.replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (text.includes(to)) { console.log('skip  ' + file + ' (already done)'); continue; }
    const n = text.split(from).length - 1;
    if (n !== 1) {
      console.log('STOP  ' + file + ': expected to find this once, found ' + n + ' times:\n      ' + from.split('\n')[0]);
      failed = true;
      continue;
    }
    text = text.replace(from, () => to);
  }
  out.push([file, crlf ? text.replace(/\n/g, '\r\n') : text]);
}
if (failed) {
  console.log('\nNothing was changed. Send me the STOP lines above.');
  process.exit(1);
}
for (const [f, t] of out) {
  fs.writeFileSync(f, t);
  console.log('ok    ' + f);
}
console.log('\nAll edits applied.');
