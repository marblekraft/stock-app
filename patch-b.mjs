import fs from 'node:fs';

const edits = {
  'server/auth.js': [
    [
      'export function requireOwnerOrAdmin(req, res, next) {',
      [
        "const cookieValue = (req, name) => {",
        "  const hit = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));",
        "  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';",
        "};",
        "",
        "// For pictures: the browser cannot add a header to an image request, so a sign-in cookie is accepted too.",
        "export function requireAuthOrCookie(req, res, next) {",
        "  if (!req.headers.authorization) {",
        "    const c = cookieValue(req, 'stock_photo');",
        "    if (c) req.headers.authorization = 'Bearer ' + c;",
        "  }",
        "  return requireAuth(req, res, next);",
        "}",
        "",
        "export function requireOwnerOrAdmin(req, res, next) {",
      ].join('\n'),
    ],
  ],
  'server/routes/models.js': [
    [
      "import { hasRole, requireAuth, requireOwnerOrAdmin } from '../auth.js';",
      "import { hasRole, requireAuth, requireAuthOrCookie, requireOwnerOrAdmin } from '../auth.js';",
    ],
    [
      "router.get('/photos/:id', async (req, res, next) => {",
      "router.get('/photos/:id', requireAuthOrCookie, async (req, res, next) => {",
    ],
    [
      "res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');",
      "res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');",
    ],
  ],
  'server/routes/auth.js': [
    [
      "    res.json({\n      token,",
      [
        "    res.cookie('stock_photo', token, {",
        "      httpOnly: true,",
        "      sameSite: 'strict',",
        "      secure: process.env.NODE_ENV === 'production',",
        "      path: '/api/photos',",
        "      maxAge: HOURS * 3600e3,",
        "    });",
        "    res.json({",
        "      token,",
      ].join('\n'),
    ],
    [
      "    res.json({ ok: true });",
      "    res.clearCookie('stock_photo', { path: '/api/photos' });\n    res.json({ ok: true });",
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
