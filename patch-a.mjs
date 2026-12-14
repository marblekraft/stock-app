import fs from 'node:fs';

const errOld = [
  "  app.use((err, _req, res, _next) => {",
  "    const status = err.status || 500;",
  "    res.status(status).json({ error: err.message || 'Server error' });",
  "  });",
].join('\n');

const errNew = [
  "  app.use((err, _req, res, _next) => {",
  "    let status = err.status || 500;",
  "    let message = err.message || 'Something went wrong';",
  "    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request could not be read'; }",
  "    if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; }",
  "    if (String(err.code || '').startsWith('LIMIT_')) { status = 400; message = 'The photos are too large or too many'; }",
  "    if (status >= 500) { console.error(err); message = 'Something went wrong'; }",
  "    res.status(status).json({ error: message });",
  "  });",
].join('\n');

const helmetNew = [
  "app.disable('x-powered-by');",
  "  app.use(",
  "    helmet({",
  "      contentSecurityPolicy: {",
  "        directives: {",
  "          ...helmet.contentSecurityPolicy.getDefaultDirectives(),",
  "          'img-src': [\"'self'\", 'data:', 'blob:'],",
  "          'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,",
  "        },",
  "      },",
  "    })",
  "  );",
  "  app.use(express.json({ limit: '100kb' }));",
].join('\n');

const paramNew = [
  "const router = Router();",
  "const isId = (v) => /^\\d{1,9}$/.test(v);",
  "router.param('id', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));",
  "router.param('pid', (_req, res, next, v) => (isId(v) ? next() : res.status(400).json({ error: 'Invalid id' })));",
].join('\n');

const edits = {
  'server/app.js': [
    ["import express from 'express';", "import express from 'express';\nimport helmet from 'helmet';"],
    ["app.use(express.json());", helmetNew],
    [errOld, errNew],
  ],
  'server/routes/models.js': [
    ["const router = Router();", paramNew],
  ],
  'server/auth.js': [
    ["export const hasRole =", "export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');\n\nexport const hasRole ="],
    ["[token]", "[hashToken(token)]"],
  ],
  'server/routes/auth.js': [
    ["import { verifyPin, requireAuth } from '../auth.js';", "import { verifyPin, requireAuth, hashToken } from '../auth.js';"],
    ["[token, rows[0].id, expiresAt]", "[hashToken(token), rows[0].id, expiresAt]"],
    ["[req.token]", "[hashToken(req.token)]"],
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
