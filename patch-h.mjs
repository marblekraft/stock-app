import fs from 'node:fs';

const file = 'server/routes/log.js';
let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');

if (text.includes('before: oldest')) {
  console.log('skip  (already done)');
  process.exit(0);
}

const newQuery = [
  "const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));",
  "    const before = Number(req.query.before) || null;",
  "    // The newest rows, shown oldest-to-newest. Pass ?before=<id> to get the rows before those.",
  "    const { rows } = await query(",
  "      `SELECT * FROM (",
  "         SELECT id, actor_name AS by, action, detail, EXTRACT(EPOCH FROM created_at) * 1000 AS at",
  "         FROM activity_log",
  "         WHERE ($1::int IS NULL OR id < $1::int)",
  "         ORDER BY id DESC",
  "         LIMIT $2::int",
  "       ) t ORDER BY id ASC`,",
  "      [before, limit]",
  "    );",
  "    const oldest = rows.length === limit ? rows[0].id : null;",
].join('\n');

const queryPattern = /const \{ rows \} = await query\(\s*`SELECT id, actor_name AS by[\s\S]*?LIMIT 200`\s*\);/;
const jsonOld = "res.json({ items: rows.map((r) => ({ id: r.id, by: r.by, action: r.action, detail: r.detail, at: Math.round(Number(r.at)) })) });";
const jsonNew = "res.json({ items: rows.map((r) => ({ id: r.id, by: r.by, action: r.action, detail: r.detail, at: Math.round(Number(r.at)) })), before: oldest });";
const reqOld = "router.get('/log', requireAuth, requireOwnerOrAdmin, async (_req, res, next) => {";
const reqNew = "router.get('/log', requireAuth, requireOwnerOrAdmin, async (req, res, next) => {";

const problems = [];
if (!queryPattern.test(text)) problems.push('the log query');
if (!text.includes(jsonOld)) problems.push('the log answer line');
if (!text.includes(reqOld)) problems.push('the route line');
if (problems.length) {
  console.log('STOP  could not find: ' + problems.join(', ') + '\nNothing was changed. Send me this message.');
  process.exit(1);
}
text = text.replace(queryPattern, () => newQuery).replace(jsonOld, () => jsonNew).replace(reqOld, () => reqNew);
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file + '\n\nAll edits applied.');
