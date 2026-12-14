// Doubt-checking tests for the stock app server.
// They talk to a RUNNING server and its TEST database and report PASS / FAIL / MISSING in plain words.
//
// Usage:  node server/tests/doubts.mjs [security|rules|gaps|lockout|all]
// Needs:  TEST_BASE_URL (for example http://localhost:3002) and DATABASE_URL pointing at a database whose name ends in _test.
//
// The tests create their own users and models (names start with "T-" or "t_"), so use a throwaway database.

import 'dotenv/config';
import pg from 'pg';
import sharp from 'sharp';
import { randomBytes } from 'node:crypto';

const BASE = (process.env.TEST_BASE_URL || '').replace(/\/$/, '');
const ONLY = process.argv[2] || 'all';
const RUN = randomBytes(3).toString('hex');
const PIN = '654321';
const die = (m) => { console.error('\n' + m + '\n'); process.exit(2); };

if (!BASE) die('Set TEST_BASE_URL first, for example:  $env:TEST_BASE_URL = "http://localhost:3002"');
const dbUrl = process.env.DATABASE_URL || '';
const dbName = dbUrl.split('/').pop().split('?')[0];
if (!/_test$/.test(dbName) && process.env.ALLOW_REAL_DB !== '1') {
    die('Safety stop: DATABASE_URL points at "' + dbName + '", which is not a test database.\nThese tests create users and models. Use a database whose name ends in _test (see the steps I gave you).');
}

// ---------- tiny test runner ----------
class Fail extends Error { }
class Missing extends Error { }
class Unsure extends Error { }
const fail = (m) => { throw new Fail(m); };
const missing = (m) => { throw new Missing(m); };
const unsure = (m) => { throw new Unsure(m); };
const expect = (cond, msg) => { if (!cond) fail(msg); };
const results = [];

async function check(group, id, title, hint, fn) {
    if (ONLY !== 'all' && ONLY !== group) return;
    let status = 'PASS';
    let msg = '';
    try {
        const r = await fn();
        if (r && r.note) { status = 'NOTE'; msg = r.note; }
    } catch (e) {
        if (e instanceof Fail) { status = 'FAIL'; msg = e.message; }
        else if (e instanceof Missing) { status = 'MISSING'; msg = e.message; }
        else if (e instanceof Unsure) { status = "CAN'T TELL"; msg = e.message; }
        else { status = "CAN'T TELL"; msg = 'The test itself hit an error: ' + (e && e.message ? e.message : e); }
    }
    results.push({ id, title, status });
    let line = `[${status}] ${id}  ${title}`;
    if (msg) line += '\n         ' + msg;
    if ((status === 'FAIL' || status === 'MISSING') && hint) line += '\n         What to do: ' + hint;
    console.log(line);
}

// ---------- http helpers ----------
async function call(method, path, { token, json, form, raw } = {}) {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    let body;
    if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
    if (raw !== undefined) { headers['content-type'] = 'application/json'; body = raw; }
    if (form) body = form;
    let res;
    try {
        res = await fetch(BASE + path, { method, headers, body });
    } catch (e) {
        unsure('Could not reach ' + BASE + ' (' + ((e.cause && e.cause.code) || e.message) + '). Is the server running on that port? You can also try 127.0.0.1 instead of localhost.');
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, data, text };
}
const unwrap = (d) => (d && (d.model || d)) || {};
const idOf = (d) => { const m = unwrap(d); return m.id ?? m.modelId; };
const listOf = (d) => (Array.isArray(d) ? d : (d && (d.items || d.entries || d.log)) || []);
const piecesOf = (m) => m.pieces || [];
const is4xx = (s) => s >= 400 && s < 500;
const JPEG = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#9a948c' } }).jpeg({ quality: 80 }).toBuffer();

async function login(username, pin) {
    const r = await call('POST', '/api/login', { json: { username, pin } });
    const token = r.data && (r.data.token || r.data.accessToken);
    return { r, token };
}

// ---------- database helpers ----------
const db = new pg.Client({ connectionString: dbUrl });
let dbReady = false;
try { await db.connect(); dbReady = true; } catch (e) { console.log("NOTE: could not connect to the database (" + e.message + "). Database checks will say CAN'T TELL."); }
const needDb = () => { if (!dbReady) unsure('No database connection, so this cannot be checked.'); };
async function txError(sql, params = []) {
    needDb();
    await db.query('BEGIN');
    try { await db.query(sql, params); return null; }
    catch (e) { return e; }
    finally { await db.query('ROLLBACK'); }
}
const guarded = new Set(['23514', 'P0001', '23505', '23503']); // the database refused it on purpose

// ---------- start: server must be reachable, seed logins must work ----------
const health = await fetch(BASE + '/api/health').catch(() => null);
if (!health) die('Could not reach ' + BASE + '/api/health. Start the server first (window A in my steps).');
const hj = await health.json().catch(() => ({}));
if (hj.db !== dbName) {
  die('Safety stop: the server at ' + BASE + ' says it uses the database "' + (hj.db || 'unknown') + '", but these tests are set up for "' + dbName + '".\nNothing was changed. Check the port number (the test server is on 3002) and restart window A with the steps I gave you.');
}
const o = await login('owner', '111111');
const rv = await login('ravi', '222222');
if (!o.token || !rv.token) die('The sample logins (owner/111111 and ravi/222222) did not work on ' + BASE + '.\nRun  npm run db:init  against the test database first.\nServer said: ' + o.r.status + ' ' + o.r.text.slice(0, 200));
let ownerTok = o.token;
const raviTok = rv.token;

async function mkUser(roles, tag) {
    const username = `t_${tag}_${RUN}`;
    const r = await call('POST', '/api/users', { token: ownerTok, json: { name: 'Test ' + tag, username, pin: PIN, roles } });
    if (r.status >= 300) unsure(`Could not create a test user (${r.status} ${r.text.slice(0, 120)}).`);
    const l = await login(username, PIN);
    if (!l.token) unsure('Created a test user but could not sign in as them.');
    return { username, token: l.token };
}

let FIELD = null;
let seq = 0;
function postModel(token, over, field) {
    const { photos = 1, bytes = JPEG, mime = 'image/jpeg', ...rest } = over;
    const f = { name: `T-${RUN}-${++seq}`, category: 'Murti', size: '2 ft', material: 'Natural Marble', price: '5000', ...rest };
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) fd.append(k, String(v));
    for (let i = 0; i < photos; i++) fd.append(field, new Blob([bytes], { type: mime }), `p${i}.jpg`);
    return call('POST', '/api/models', { token, form: fd }).then((r) => ({ r, name: f.name }));
}
async function makeModel(over = {}) {
  const fields = FIELD ? [FIELD] : ['photos', 'photo', 'files', 'images'];
  const tried = [];
  for (const field of fields) {
    const x = await postModel(ownerTok, over, field);
    if (x.r.status < 300) { FIELD = field; return { id: idOf(x.r.data), name: x.name }; }
    tried.push(field + ' -> ' + x.r.status + ' ' + x.r.text.slice(0, 120));
  }
  unsure('Could not create a test model with a photo. Every try failed:\n           ' + tried.join('\n           '));
}
const getModel = async (id, token = ownerTok) => { const r = await call('GET', '/api/models/' + id, { token }); return { r, m: unwrap(r.data) }; };
async function photoIdOf(modelId) {
    const { m } = await getModel(modelId);
    const first = (m.photos && m.photos[0]) ?? (m.photoIds && m.photoIds[0]);
    const pid = first && typeof first === 'object' ? first.id : first;
    if (pid === undefined || pid === null) unsure('Could not find a photo id in GET /api/models/:id. Send me that response.');
    return pid;
}
async function newPiece(modelId) {
    const before = new Set(piecesOf((await getModel(modelId)).m).map((p) => p.id));
    const r = await call('POST', `/api/models/${modelId}/pieces`, { token: ownerTok, json: { count: 1 } });
    if (r.status >= 300) unsure(`Could not add a test piece (${r.status} ${r.text.slice(0, 120)}).`);
    const p = piecesOf((await getModel(modelId)).m).find((x) => !before.has(x.id));
    if (!p) unsure('Added a piece but could not find it in the model.');
    return p.id;
}
const patchPiece = (mid, pid, token, json) => call('PATCH', `/api/models/${mid}/pieces/${pid}`, { token, json });
let base = null;
const ensureBase = async () => (base ??= await makeModel());
const getLog = async () => listOf((await call('GET', '/api/log', { token: ownerTok })).data);

// =====================================================================
// GROUP 1: security
// =====================================================================
await check('security', 'S1', 'Photos need a login', 'Make GET /api/photos/:id require the login token (the app can then load photos with the token).', async () => {
    const b = await ensureBase();
    const pid = await photoIdOf(b.id);
    const r = await call('GET', `/api/photos/${pid}`);
    expect(r.status === 401 || r.status === 403, `A photo opened with no login at all (status ${r.status}). Anyone who guesses the number can see it.`);
    const ok = await call('GET', `/api/photos/${pid}`, { token: ownerTok });
    expect(ok.status === 200, `With a login the photo should open, but the status was ${ok.status}.`);
});

await check('security', 'S2', 'Login tokens are not stored as plain text', 'Store only a scrambled (hashed) copy of each token in the sessions table.', async () => {
    needDb();
    const r = await db.query('select count(*)::int as n from sessions where token::text = $1', [ownerTok]);
    expect(r.rows[0].n === 0, 'The real login token is sitting in the sessions table. If the database leaks, every active login can be copied.');
});

await check('security', 'S3', 'Disabling a user ends their login at once', 'When an Admin disables a user, delete that user\'s sessions (or check "active" on every request).', async () => {
    const u = await mkUser(['sales'], 'dis');
    const before = await call('GET', '/api/me', { token: u.token });
    expect(before.status === 200, 'Setup problem: the new user could not call /api/me (' + before.status + ').');
    const d = await call('PATCH', `/api/users/${u.username}/active`, { token: ownerTok, json: { active: false } });
    if (d.status >= 300) unsure(`Could not disable the test user (${d.status} ${d.text.slice(0, 120)}).`);
    const after = await call('GET', '/api/me', { token: u.token });
    expect(after.status === 401 || after.status === 403, `A disabled user can still use the app with their old login (status ${after.status}).`);
    const again = await login(u.username, PIN);
    expect(!again.token, 'A disabled user can still sign in again.');
});

await check('security', 'S4', 'An expired login is refused', 'Compare expires_at with the current time on every request.', async () => {
    needDb();
    const u = await mkUser(['sales'], 'exp');
    await db.query('update sessions set expires_at = now() - interval \'1 minute\' where user_id = (select id from users where username = $1)', [u.username]);
    const r = await call('GET', '/api/me', { token: u.token });
    expect(r.status === 401, `An expired login still works (status ${r.status}).`);
});

await check('security', 'S5', 'The activity log cannot be changed or deleted in the database', 'Add a database trigger that raises an error on UPDATE and DELETE of activity_log (the app\'s own account included).', async () => {
    const entries = await getLog();
    if (entries.length === 0) unsure('The log is empty, so there is nothing to try to change.');
    const upd = await txError('update activity_log set action = action where id = (select min(id) from activity_log)');
    const del = await txError('delete from activity_log where id = (select min(id) from activity_log)');
    const bad = [];
    if (!upd) bad.push('changed');
    if (!del) bad.push('deleted');
    expect(bad.length === 0, 'A log row could be ' + bad.join(' and ') + '. Right now the log is only protected by the app being careful.');
    if (!guarded.has(upd.code) || !guarded.has(del.code)) unsure(`The database refused, but with an unexpected error (${upd.code} / ${del.code}). Check it was on purpose: ${upd.message}`);
});

await check('security', 'S6', 'The database itself blocks made-to-order on Marble Dust', 'Add a CHECK or trigger so a Marble Dust piece can never have made_to_order = true.', async () => {
    needDb();
    const m = await db.query("select id from models where material = 'Marble Dust' limit 1");
    if (!m.rows.length) unsure('There is no Marble Dust model in the test database.');
    const e = await txError("insert into pieces (model_id, status, made_to_order) values ($1, 'in_stock', true)", [m.rows[0].id]);
    expect(e !== null, 'The database accepted a Marble Dust piece with made-to-order on. Only the app code stops this today.');
    if (!guarded.has(e.code)) unsure(`The insert failed for another reason (${e.code}: ${e.message}).`);
});

await check('security', 'S7', 'The database itself blocks a Sold piece without a price', 'Add a CHECK so status = sold needs sold_price > 0.', async () => {
    needDb();
    const m = await db.query('select id from models limit 1');
    const e = await txError("insert into pieces (model_id, status, made_to_order, sold_price) values ($1, 'sold', false, null)", [m.rows[0].id]);
    expect(e !== null, 'The database accepted a Sold piece with no sold price.');
    if (!guarded.has(e.code)) unsure(`The insert failed for another reason (${e.code}: ${e.message}).`);
});

await check('security', 'S8', 'Usernames are unique even with different capital letters', 'Add a unique index on lower(username).', async () => {
    needDb();
    let e = null;
    for (const roles of ['{sales}', '["sales"]']) {
        e = await txError("insert into users (username, name, pin_hash, roles, active) values (upper('owner'), 'x', 'x', $1, true)", [roles]);
        if (!e || !['22P02', '42804', '42883'].includes(e.code)) break;
    }
    expect(e !== null, 'A second user named "OWNER" was accepted next to "owner".');
    if (e.code !== '23505') unsure(`The insert failed for another reason (${e.code}: ${e.message}).`);
});

await check('security', 'S9', 'Errors do not show technical details', 'Add an error handler that returns a short message and logs the details on the server only.', async () => {
    const bad = [];
    const probes = [
        await call('GET', '/api/models/not-a-number', { token: ownerTok }),
        await call('GET', '/api/models/999999999', { token: ownerTok }),
        await call('POST', '/api/login', { raw: '{bad json' }),
    ];
    for (const r of probes) {
        if (r.status >= 500) bad.push('status ' + r.status);
        if (/node_modules|\n\s+at |syntax error|invalid input syntax|SELECT |select \* from/i.test(r.text)) bad.push('technical text in a ' + r.status + ' answer');
    }
    expect(bad.length === 0, 'Problems: ' + bad.join('; '));
});

await check('security', 'S10', 'Very large requests are refused', 'Set a body size limit (express.json({ limit: "100kb" }) is the default; make sure nothing raised it).', async () => {
    const r = await call('POST', '/api/login', { json: { username: 'a'.repeat(2_000_000), pin: '111111' } });
    expect(r.status === 413 || r.status === 400, `A 2 MB login request was accepted (status ${r.status}).`);
});

await check('security', 'S11', 'Basic security headers are on', 'Use the helmet package (app.use(helmet())) and turn off x-powered-by.', async () => {
    const r = await call('GET', '/api/health');
    const bad = [];
    if (r.headers.get('x-powered-by')) bad.push('the server announces "' + r.headers.get('x-powered-by') + '"');
    if (!r.headers.get('x-content-type-options')) bad.push('x-content-type-options is missing');
    expect(bad.length === 0, bad.join('; ') + '.');
});

await check('security', 'S12', 'Reminder: sample logins', '', async () => {
    const l = await login('owner', '111111');
    if (l.token) return { note: 'The sample logins (owner/111111, ravi/222222) work here. They, and the 30 sample models, must not exist on the live server.' };
});

// =====================================================================
// GROUP 2: rules by role
// =====================================================================
let ownerOnly = null;
const getOwnerOnly = async () => (ownerOnly ??= await mkUser(['owner'], 'own'));

await check('rules', 'R1', 'Sales cannot do owner or admin things', 'Return 403 for these actions when the person is only Sales.', async () => {
    const b = await ensureBase();
    const bad = [];
    const m = await postModel(raviTok, {}, FIELD);
    if (m.r.status !== 403) bad.push(`create a model (got ${m.r.status})`);
    const p = await call('PATCH', `/api/models/${b.id}`, { token: raviTok, json: { price: 1234 } });
    if (p.status !== 403) bad.push(`change a price (got ${p.status})`);
    const u = await call('GET', '/api/users', { token: raviTok });
    if (u.status !== 403) bad.push(`list users (got ${u.status})`);
    const lg = await call('GET', '/api/log', { token: raviTok });
    if (lg.status !== 403) bad.push(`read the log (got ${lg.status})`);
    expect(bad.length === 0, 'Sales was allowed to: ' + bad.join(', ') + '.');
});

await check('rules', 'R2', 'An Owner who is not an Admin: can edit and read the log, cannot manage users', 'Users screen and API: Admin only. Price and log: Owner or Admin.', async () => {
    const b = await ensureBase();
    const t = (await getOwnerOnly()).token;
    const bad = [];
    const u = await call('GET', '/api/users', { token: t });
    if (u.status !== 403) bad.push(`could list users (got ${u.status})`);
    const p = await call('PATCH', `/api/models/${b.id}`, { token: t, json: { price: 5100 } });
    if (p.status >= 300) bad.push(`could not change a price (got ${p.status})`);
    const lg = await call('GET', '/api/log', { token: t });
    if (lg.status !== 200) bad.push(`could not read the log (got ${lg.status})`);
    expect(bad.length === 0, 'Owner rights are wrong: ' + bad.join(', ') + '.');
});

await check('rules', 'R3', 'Admin can list users', 'Check the Admin role on GET /api/users.', async () => {
    const r = await call('GET', '/api/users', { token: ownerTok });
    expect(r.status === 200, 'The Admin got status ' + r.status + '.');
});

await check('rules', 'R4', 'A user needs a 6-digit PIN and a free username', 'Validate the PIN with /^\\d{6}$/ and refuse repeated usernames.', async () => {
    const bad = [];
    for (const pin of ['12345', '1234567', 'abcdef']) {
        const r = await call('POST', '/api/users', { token: ownerTok, json: { name: 'x', username: `t_pin_${RUN}_${pin}`, pin, roles: ['sales'] } });
        if (!is4xx(r.status)) bad.push(`PIN "${pin}" was accepted (status ${r.status})`);
    }
    const dup = await call('POST', '/api/users', { token: ownerTok, json: { name: 'x', username: 'owner', pin: PIN, roles: ['sales'] } });
    if (!is4xx(dup.status)) bad.push('a second "owner" was accepted (status ' + dup.status + ')');
    expect(bad.length === 0, bad.join('; ') + '.');
});

await check('rules', 'R5', 'Add stock accepts 1 to 50 only', 'Check count is a whole number from 1 to 50.', async () => {
    const b = await makeModel();
    const bad = [];
    for (const count of [0, 51, -1, 2.5]) {
        const r = await call('POST', `/api/models/${b.id}/pieces`, { token: ownerTok, json: { count } });
        if (!is4xx(r.status)) bad.push(`count ${count} was accepted (status ${r.status})`);
    }
    const before = piecesOf((await getModel(b.id)).m).length;
    const ok = await call('POST', `/api/models/${b.id}/pieces`, { token: ownerTok, json: { count: 3 } });
    if (ok.status >= 300) bad.push('count 3 was refused (status ' + ok.status + ')');
    const after = piecesOf((await getModel(b.id)).m).length;
    if (after - before !== 3) bad.push(`3 pieces should have been added but ${after - before} were`);
    expect(bad.length === 0, bad.join('; ') + '.');
});

await check('rules', 'R6', 'Marking Sold needs a price', 'Refuse status = sold unless soldPrice is a positive number.', async () => {
    const b = await ensureBase();
    const pid = await newPiece(b.id);
    const no = await patchPiece(b.id, pid, raviTok, { status: 'sold' });
    expect(is4xx(no.status), `Sold without a price was accepted (status ${no.status}).`);
    const yes = await patchPiece(b.id, pid, raviTok, { status: 'sold', soldPrice: 4500 });
    expect(yes.status < 300, `Sold with a price was refused (status ${yes.status}: ${yes.text.slice(0, 100)}).`);
});

await check('rules', 'R7', 'Once Sold, Sales cannot change it but the Owner can', 'Return 403 when Sales edits a Sold piece.', async () => {
    const b = await ensureBase();
    const pid = await newPiece(b.id);
    const s = await patchPiece(b.id, pid, raviTok, { status: 'sold', soldPrice: 4000 });
    if (s.status >= 300) unsure('Could not mark the test piece Sold (' + s.status + ').');
    const back = await patchPiece(b.id, pid, raviTok, { status: 'in_stock' });
    expect(back.status === 403, `Sales changed a Sold piece back (status ${back.status}).`);
    const fix = await patchPiece(b.id, pid, ownerTok, { status: 'in_stock' });
    expect(fix.status < 300, `The Owner could not correct a Sold piece (status ${fix.status}).`);
});

await check('rules', 'R8', 'Made-to-order: Owner or Admin only, and only for Natural Marble', 'Check the role and the model material before changing made-to-order.', async () => {
    const nat = await ensureBase();
    const dust = await makeModel({ material: 'Marble Dust' });
    const pn = await newPiece(nat.id);
    const pd = await newPiece(dust.id);
    const bad = [];
    const s = await patchPiece(nat.id, pn, raviTok, { madeToOrder: true });
    if (s.status !== 403) bad.push(`Sales could switch it (status ${s.status})`);
    const ok = await patchPiece(nat.id, pn, ownerTok, { madeToOrder: true });
    if (ok.status >= 300) bad.push(`Owner could not switch it on a Natural Marble piece (status ${ok.status})`);
    const d = await patchPiece(dust.id, pd, ownerTok, { madeToOrder: true });
    if (!is4xx(d.status)) bad.push(`it was allowed on a Marble Dust piece (status ${d.status})`);
    expect(bad.length === 0, bad.join('; ') + '.');
});

await check('rules', 'R9', 'Hidden models are hidden from Sales', 'Ignore showHidden unless the person is Owner or Admin.', async () => {
    const h = await makeModel();
    const hide = await call('PATCH', `/api/models/${h.id}`, { token: ownerTok, json: { hidden: true } });
    if (hide.status >= 300) unsure('Could not hide the test model (' + hide.status + ').');
    const q = encodeURIComponent(h.name);
    const sales = listOf((await call('GET', `/api/models?q=${q}&showHidden=true`, { token: raviTok })).data);
    const owner = listOf((await call('GET', `/api/models?q=${q}&showHidden=true`, { token: ownerTok })).data);
    expect(!sales.some((m) => m.id === h.id), 'Sales can see a hidden model.');
    expect(owner.some((m) => m.id === h.id), 'The Owner cannot see a hidden model, even with showHidden.');
});

await check('rules', 'R10', 'A price must be a positive number', 'Validate price before saving.', async () => {
    const b = await ensureBase();
    const bad = [];
    for (const price of [-5, 0, 'abc']) {
        const r = await call('PATCH', `/api/models/${b.id}`, { token: ownerTok, json: { price } });
        if (!is4xx(r.status)) bad.push(`price ${JSON.stringify(price)} was accepted (status ${r.status})`);
    }
    expect(bad.length === 0, bad.join('; ') + '.');
});

await check('rules', 'R11', 'The last active Admin cannot be disabled or demoted', 'Count the other active Admins inside the same database transaction before disabling or demoting.', async () => {
  const a2 = await mkUser(['admin'], 'adm');
  const recovery = "If you are now locked out, run:  update users set active = true where username = 'owner';";
  let off = null;
  let self = null;
  let demote = null;
  try {
    // Test Admins left over from earlier runs would hide the rule, so switch them off first.
    const all = listOf((await call('GET', '/api/users', { token: ownerTok })).data);
    for (const u of all) {
      if (u.username !== 'owner' && u.username !== a2.username && u.active !== false && Array.isArray(u.roles) && u.roles.includes('admin')) {
        await call('PATCH', '/api/users/' + u.username + '/active', { token: ownerTok, json: { active: false } });
      }
    }
    off = await call('PATCH', '/api/users/owner/active', { token: a2.token, json: { active: false } });
    if (off.status < 300) {
      self = await call('PATCH', '/api/users/' + a2.username + '/active', { token: a2.token, json: { active: false } });
      demote = await call('PATCH', '/api/users/' + a2.username + '/roles', { token: a2.token, json: { roles: ['sales'] } });
    }
  } finally {
    await call('PATCH', '/api/users/owner/active', { token: a2.token, json: { active: true } });
    if (dbReady) await db.query("update users set active = true where username = 'owner'");
    const l = await login('owner', '111111');
    if (l.token) ownerTok = l.token;
  }
  if (!off || off.status >= 300) unsure('Setup problem: a second Admin could not disable the first (' + (off && off.status) + ').');
  expect(is4xx(self.status), 'The last Admin could disable themselves (status ' + self.status + '). ' + recovery);
  expect(is4xx(demote.status), 'The last Admin could remove their own Admin role (status ' + demote.status + '). ' + recovery);
});

// =====================================================================
// GROUP 3: things I assumed or that the plan needs (gaps)
// =====================================================================
await check('gaps', 'G1', 'Phones can ask "what changed?" (live sync)', 'Add updated_at columns and a GET /api/changes?since=... action. Without it a phone only sees other changes after a reload.', async () => {
    const r = await call('GET', '/api/changes?since=0', { token: ownerTok });
    if (r.status === 404) missing('No /api/changes action was found.');
    expect(r.status === 200, 'It answered with status ' + r.status + '.');
});

await check('gaps', 'G2', 'A model can get a public preview link', 'Add a share_links table, a random code per model, and a public page that shows only photos, name, size and price.', async () => {
    const b = await ensureBase();
    const r = await call('POST', `/api/models/${b.id}/share-link`, { token: ownerTok });
    if (r.status === 404) missing('No share-link action was found (tried POST /api/models/:id/share-link).');
    expect(r.status < 300, 'It answered with status ' + r.status + '.');
});

await check('gaps', 'G3', 'Photos can be cached by the phone', 'Send an ETag and a Cache-Control header with every photo.', async () => {
    const b = await ensureBase();
    const pid = await photoIdOf(b.id);
    const r = await call('GET', `/api/photos/${pid}`, { token: ownerTok });
    expect(r.headers.get('etag') || r.headers.get('cache-control'), 'The photo has no ETag and no Cache-Control, so the phone downloads it again every time.');
});

await check('gaps', 'G4', 'A small preview copy of each photo exists', 'Make a small copy (about 600 px) when a photo is uploaded and serve it to the list.', async () => {
    const b = await ensureBase();
    const pid = await photoIdOf(b.id);
    const r = await call('GET', `/api/photos/${pid}/preview`, { token: ownerTok });
    if (r.status === 404) missing('No preview route was found (tried /api/photos/:id/preview). The list probably downloads full-size photos.');
    expect(r.status === 200, 'It answered with status ' + r.status + '.');
});

await check('gaps', 'G5', 'Uploading a file that is not a picture is refused', 'Check the real file type on upload.', async () => {
    await ensureBase();
    const x = await postModel(ownerTok, { bytes: Buffer.from('this is not a picture'), mime: 'text/plain' }, FIELD);
    expect(!(x.r.status < 300), 'A text file was accepted as a photo.');
});

await check('gaps', 'G6', 'A huge photo is refused', 'Set a size limit on uploads (for example 10 MB per photo).', async () => {
    await ensureBase();
    const x = await postModel(ownerTok, { bytes: Buffer.alloc(15 * 1024 * 1024, 1) }, FIELD);
    expect(!(x.r.status < 300), 'A 15 MB photo was accepted.');
});

await check('gaps', 'G7', 'There is a limit on photos per model', 'Refuse more than a set number of photos (the plan suggested 12).', async () => {
    await ensureBase();
    const x = await postModel(ownerTok, { photos: 13 }, FIELD);
    expect(!(x.r.status < 300), '13 photos were accepted for one model.');
});

await check('gaps', 'G8', 'Pieces and models keep the dates and names the plan needs', 'Add the missing columns with a small database change.', async () => {
    needDb();
    const want = { pieces: ['sold_at', 'sold_by', 'created_at', 'added_by', 'status_changed_at'], models: ['created_at', 'updated_at'] };
    const lack = [];
    for (const [table, cols] of Object.entries(want)) {
        const r = await db.query('select column_name from information_schema.columns where table_name = $1', [table]);
        const have = new Set(r.rows.map((x) => x.column_name));
        for (const c of cols) if (!have.has(c)) lack.push(`${table}.${c}`);
    }
    if (lack.length) missing('Missing columns: ' + lack.join(', ') + '.');
});

await check('gaps', 'G9', 'Every important action is written to the log', 'Write a log row for each action that is missing.', async () => {
    const entries0 = await getLog();
    const hasId = entries0.length && entries0[0].id !== undefined;
    const maxId = hasId ? Math.max(...entries0.map((e) => Number(e.id))) : 0;
    const n0 = entries0.length;
    const m = await makeModel();
    const pid = await newPiece(m.id);
    await patchPiece(m.id, pid, ownerTok, { status: 'reserved' });
    await patchPiece(m.id, pid, ownerTok, { madeToOrder: true });
    await call('PATCH', `/api/models/${m.id}`, { token: ownerTok, json: { price: 5300 } });
    await mkUser(['sales'], 'log');
    await call('POST', '/api/share-log', { token: ownerTok, json: { models: [m.id] } });
    const after = await getLog();
    const fresh = hasId ? after.filter((e) => Number(e.id) > maxId) : after.slice(0, Math.max(0, after.length - n0));
    if (!hasId && after.length === n0) unsure('The log did not grow, or it is limited to a fixed number of rows. Send me one GET /api/log response.');
    const names = fresh.map((e) => e.action);
    expect(fresh.length >= 7, `7 actions were done (create model, add stock, status, made-to-order, price, new user, share) but only ${fresh.length} log rows appeared: ${names.join(', ') || 'none'}.`);
});

await check('gaps', 'G10', 'A model\'s name, size and material can be edited', 'Let PATCH /api/models/:id change name, size, category and material (Owner or Admin).', async () => {
    const m = await makeModel();
    const r = await call('PATCH', `/api/models/${m.id}`, { token: ownerTok, json: { name: m.name + '-edited' } });
    if (r.status >= 400) missing('The edit was refused (status ' + r.status + '). Only price and hidden can be changed today.');
    const after = (await getModel(m.id)).m;
    expect(after.name === m.name + '-edited', 'The request was accepted but the name did not change.');
});

// =====================================================================
// GROUP 4: lockout (runs last, because it can block this computer for a while)
// =====================================================================
await check('lockout', 'L1', 'Repeated wrong PINs lock the login', 'After 5 wrong tries, refuse logins for 10 minutes (per username, and slow down repeated tries from one address).', async () => {
    const u = await mkUser(['sales'], 'lock');
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call('POST', '/api/login', { json: { username: u.username, pin: '000000' } })).status);
    const right = await login(u.username, PIN);
    const locked = statuses.some((s) => s === 429 || s === 423) || !right.token;
    expect(locked, `6 wrong PINs in a row (statuses ${statuses.join(', ')}) and then the right PIN still worked. There is no lockout.`);
    return { note: `Lockout is working (statuses ${statuses.join(', ')}). If the next runs fail with 429, wait 10 minutes or restart the server.` };
});

// ---------- summary ----------
const count = (s) => results.filter((r) => r.status === s).length;
console.log('\n----------------------------------------');
console.log(`PASS ${count('PASS')}   FAIL ${count('FAIL')}   MISSING ${count('MISSING')}   NOTE ${count('NOTE')}   CAN'T TELL ${count("CAN'T TELL")}`);
const todo = results.filter((r) => r.status === 'FAIL' || r.status === 'MISSING');
if (todo.length) console.log('To fix: ' + todo.map((r) => r.id).join(', '));
if (dbReady) await db.end();
process.exit(todo.length ? 1 : 0);