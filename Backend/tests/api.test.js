/**
 * tests/api.test.js — API tests against a real (local) MongoDB.
 *
 * Run:  npm test          (needs Docker Mongo running on localhost:27017)
 *
 * Uses its own database, tiltiva_test, and drops it at the end, so it never
 * touches your journal. TEST_MONGODB_URI overrides the address; it must be local
 * and its database name must contain "test", or the run stops before connecting.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const TEST_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/tiltiva_test';
if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(TEST_URI) || !/\/[^/?]*test[^/?]*(\?|$)/.test(TEST_URI)) {
  throw new Error(`Refusing to run tests against ${TEST_URI}: use a local database whose name contains "test"`);
}

delete process.env.SIGNUPS_OPEN;   // open by default; one test closes them
const crypto = require('node:crypto');
const app = require('../server');
const Screenshot = require('../models/Screenshot');
const User = require('../models/User');

let server, base;
const users = {};   // name → { token, id }

// Each request comes from its own made-up IP (the app trusts one proxy hop), so the
// per-IP rate limits don't trip across the suite; pass ip to test a limit on purpose.
const randomIp = () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`;
async function call(method, path, { token, body, ip = randomIp() } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, 'X-Forwarded-Proto': 'https', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const as = (who) => ({
  get: (p) => call('GET', p, { token: users[who].token }),
  post: (p, body) => call('POST', p, { token: users[who].token, body }),
  put: (p, body) => call('PUT', p, { token: users[who].token, body }),
  del: (p) => call('DELETE', p, { token: users[who].token }),
  patch: (p, body) => call('PATCH', p, { token: users[who].token, body }),
});
const newTrade = (who, extra = {}) => as(who).post('/api/trades', { symbol: 'NQ', date: '2026-12-14', direction: 'long', profitLoss: 100, ...extra }).then((r) => r.body.trade);

// Smallest valid PNG header bytes: enough for the server's magic-byte check
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

before(async () => {
  await mongoose.connect(TEST_URI);
  await mongoose.connection.dropDatabase();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  for (const name of ['ana', 'ben']) users[name] = await signup(name, `zz.${name}.test@example.studio`);
});

// Sign up, confirm the email (as the emailed link would), log in
async function signup(name, email, password = 'password123') {
  const r = await call('POST', '/api/auth/register', { body: { name, email, password, tradingExperience: 'beginner' } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  await User.updateOne({ email }, { emailVerified: true });
  const login = await call('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { token: login.body.token, id: login.body.user.id };
}

after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  server.close();
});

/* ── Auth ──────────────────────────────────────────────────────────────── */

test('login works with the right password and fails with the wrong one', async () => {
  const ok = await call('POST', '/api/auth/login', { body: { email: "zz.ana.test@example.studio", password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  const bad = await call('POST', '/api/auth/login', { body: { email: "zz.ana.test@example.studio", password: 'wrong-password' } });
  assert.equal(bad.status, 401);
});

test('protected routes need a token', async () => {
  assert.equal((await call('GET', '/api/trades')).status, 401);
});

test('malformed JSON is a 400, not a 500', async () => {
  const r = await call('POST', '/api/auth/login', { body: '{"email":' });
  assert.equal(r.status, 400);
});

test('preferences: a partial update keeps the other fields', async () => {
  await as('ana').put('/api/auth/preferences', { currency: 'eur', darkMode: true });
  const r = await as('ana').put('/api/auth/preferences', { darkMode: false });
  assert.equal(r.body.user.preferences.currency, 'eur');
  assert.equal(r.body.user.preferences.darkMode, false);
});

/* ── Trades ────────────────────────────────────────────────────────────── */

test('typed P&L is kept as typed and result follows it', async () => {
  const t = await newTrade('ana', { entryPrice: 100, exitPrice: 90, shares: 1, profitLoss: '$1,250.50' });
  assert.equal(t.profitLoss, 1250.5);       // never recalculated from prices
  assert.equal(t.result, 'win');
});

test('bad enum values are dropped on create and update (sessions are kept as typed)', async () => {
  const t = await newTrade('ana', { marketCondition: 'sideways', notes: { emotionBefore: 'CALM', emotionAfter: 'ecstatic', session: 'lunch' } });
  assert.equal(t.emotionBefore, 'calm');
  assert.equal(t.emotionAfter, null);
  assert.equal(t.session, 'lunch');                 // sessions are free text now
  assert.equal(t.marketCondition, undefined);
  const u = (await as('ana').put(`/api/trades/${t._id}`, { notes: { emotionBefore: 'nope', session: 'Morning' } })).body.trade;
  assert.equal(u.emotionBefore, null);
  assert.equal(u.session, 'Morning');
});

test('a partial update leaves P&L, side and setup alone', async () => {
  const t = await newTrade('ana', { direction: 'short', model: 'Pullback', profitLoss: -80 });
  const u = (await as('ana').put(`/api/trades/${t._id}`, { notes: { whatWentRight: 'Took the stop' } })).body.trade;
  assert.equal(u.profitLoss, -80);
  assert.equal(u.result, 'loss');
  assert.equal(u.direction, 'short');
  assert.equal(u.model, 'Pullback');
});

test('an empty price clears it; a blank setup clears it', async () => {
  const t = await newTrade('ana', { entryPrice: 100, stopLoss: 95, model: 'ORB' });
  const u = (await as('ana').put(`/api/trades/${t._id}`, { entryPrice: '', stopLoss: '', strategy: '' })).body.trade;
  assert.equal(u.entryPrice, null);
  assert.equal(u.stopLoss, null);
  assert.equal(u.model, null);
});

test("another user's trade is a 404 for read, update, delete and images", async () => {
  const t = await newTrade('ana');
  const ben = as('ben');
  assert.equal((await ben.put(`/api/trades/${t._id}`, { profitLoss: 1 })).status, 404);
  assert.equal((await ben.del(`/api/trades/${t._id}`)).status, 404);
  assert.equal((await ben.post(`/api/trades/${t._id}/screenshots`, { mime: 'image/png', data: PNG.toString('base64') })).status, 404);
  assert.ok(!(await ben.get('/api/trades')).body.trades.some((x) => x._id === t._id));
});

test('mistake tags and broken rules are cleaned: strings only, trimmed, deduped', async () => {
  const t = await newTrade('ana', { notes: { mistakeTags: [' Moved stop ', 'Moved stop', 42, '', { $gt: '' }], brokenRules: ['Max 2 trades', 'x'.repeat(81)] } });
  assert.deepEqual(t.mistakeTag, ['Moved stop']);
  assert.deepEqual(t.brokenRules, ['Max 2 trades']);
});

/* ── Playbook: rename / merge / delete across trades ───────────────────── */

test('renaming a rule updates every trade; renaming onto another merges without duplicates', async () => {
  const a = as('ana');
  await a.post('/api/settings/items', { kind: 'rule', name: 'No chasing' });
  await a.post('/api/settings/items', { kind: 'rule', name: 'Wait for the level' });
  const t1 = await newTrade('ana', { notes: { brokenRules: ['No chasing'] } });
  const t2 = await newTrade('ana', { notes: { brokenRules: ['No chasing', 'Wait for the level'] } });

  const r = await a.put('/api/settings/items', { kind: 'rule', from: 'No chasing', to: 'Wait for the level' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.settings.rules, ['Wait for the level']);
  const trades = (await a.get('/api/trades')).body.trades;
  assert.deepEqual(trades.find((t) => t._id === t1._id).brokenRules, ['Wait for the level']);
  assert.deepEqual(trades.find((t) => t._id === t2._id).brokenRules, ['Wait for the level']);
});

test('deleting a setup clears it from trades; other users are untouched', async () => {
  const mine = await newTrade('ana', { model: 'Gap fill' });
  const theirs = await newTrade('ben', { model: 'Gap fill' });
  const r = await as('ana').del('/api/settings/items?kind=setup&name=Gap%20fill');
  assert.equal(r.body.trades, 1);
  assert.equal((await as('ana').get('/api/trades')).body.trades.find((t) => t._id === mine._id).model, null);
  assert.equal((await as('ben').get('/api/trades')).body.trades.find((t) => t._id === theirs._id).model, 'Gap fill');
});

test('playbook rejects unknown kinds and empty names', async () => {
  assert.equal((await as('ana').post('/api/settings/items', { kind: 'customFields', name: 'x' })).status, 400);
  assert.equal((await as('ana').post('/api/settings/items', { kind: 'rule', name: '   ' })).status, 400);
});

/* ── Chart images ──────────────────────────────────────────────────────── */

test('chart images: upload, read back, list, delete', async () => {
  const t = await newTrade('ana');
  const a = as('ana');
  const up = await a.post(`/api/trades/${t._id}/screenshots`, { mime: 'image/png', data: PNG.toString('base64') });
  assert.equal(up.status, 201);
  const sid = up.body.screenshot._id;

  const img = await a.get(`/api/trades/${t._id}/screenshots/${sid}`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.ok(PNG.equals(img.body));
  assert.equal((await a.get(`/api/trades/${t._id}/screenshots`)).body.screenshots.length, 1);
  assert.equal((await as('ben').get(`/api/trades/${t._id}/screenshots/${sid}`)).status, 404);

  assert.equal((await a.del(`/api/trades/${t._id}/screenshots/${sid}`)).status, 200);
  const after = (await a.get('/api/trades')).body.trades.find((x) => x._id === t._id);
  assert.deepEqual(after.screenshots, []);
});

test('chart images: wrong bytes, oversize and a seventh image are refused', async () => {
  const t = await newTrade('ana');
  const a = as('ana');
  const post = (mime, buf) => a.post(`/api/trades/${t._id}/screenshots`, { mime, data: buf.toString('base64') });
  assert.equal((await post('image/png', Buffer.from('GIF89a not a png'))).status, 400);
  assert.equal((await post('image/jpeg', PNG)).status, 400);          // claims JPEG, is PNG
  assert.equal((await post('image/svg+xml', PNG)).status, 400);
  const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
  assert.equal((await post('image/png', big)).status, 400);
  for (let i = 0; i < 6; i++) assert.equal((await post('image/png', PNG)).status, 201);
  assert.equal((await post('image/png', PNG)).status, 400);
  assert.equal((await a.get('/api/trades/not-an-id/screenshots')).status, 404);
});

test('deleting a trade deletes its chart images', async () => {
  const t = await newTrade('ana');
  await as('ana').post(`/api/trades/${t._id}/screenshots`, { mime: 'image/png', data: PNG.toString('base64') });
  assert.equal(await Screenshot.countDocuments({ trade: t._id }), 1);
  await as('ana').del(`/api/trades/${t._id}`);
  assert.equal(await Screenshot.countDocuments({ trade: t._id }), 0);
});

/* ── Goals ─────────────────────────────────────────────────────────────── */

test('an auto-tracked goal follows the journal and completes at its target', async () => {
  const b = as('ben');
  await b.del('/api/trades/all');
  const goal = (await b.post('/api/goals', { title: 'Make 500', type: 'profit', targetValue: 500, unit: 'dollar', startDate: '2026-11-01', autoTrack: true })).body.goal;
  assert.equal(goal.currentValue, 0);

  await newTrade('ben', { date: '2026-10-30', profitLoss: 9999 });   // before the start date: not counted
  await newTrade('ben', { date: '2026-11-03', profitLoss: 300 });
  let g = (await b.get(`/api/goals/${goal._id}`)).body.goal;
  assert.equal(g.currentValue, 300);
  assert.equal(g.status, 'active');

  await newTrade('ben', { date: '2026-11-04', profitLoss: 250 });
  g = (await b.get(`/api/goals/${goal._id}`)).body.goal;
  assert.equal(g.currentValue, 550);
  assert.equal(g.status, 'completed');
});

test('a win-rate goal counts only its own dates', async () => {
  const b = as('ben');
  await b.del('/api/trades/all');
  await newTrade('ben', { date: '2026-12-01', profitLoss: 10 });
  await newTrade('ben', { date: '2026-12-02', profitLoss: -10 });
  await newTrade('ben', { date: '2026-12-20', profitLoss: -10 });     // after the target date
  const g = (await b.post('/api/goals', { title: 'WR', type: 'winRate', targetValue: 90, unit: 'percent', startDate: '2026-12-01', targetDate: '2026-12-02', autoTrack: true })).body.goal;
  assert.equal(g.currentValue, 50);
});

test('a profit goal leaves eval money out', async () => {
  const b = as('ben');
  await b.del('/api/trades/all');
  await newTrade('ben', { date: '2026-11-03', profitLoss: 300 });
  await newTrade('ben', { date: '2026-11-03', profitLoss: 900, isEval: true });
  const g = (await b.post('/api/goals', { title: 'Real 500', type: 'profit', targetValue: 500, unit: 'dollar', startDate: '2026-11-01', autoTrack: true })).body.goal;
  assert.equal(g.currentValue, 300);
});

test('a drawdown goal fails when its limit is reached', async () => {
  const b = as('ben');
  const g = (await b.post('/api/goals', { title: 'Max DD', type: 'drawdown', targetValue: 1000, unit: 'dollar' })).body.goal;
  const r = await b.patch(`/api/goals/${g._id}/progress`, { currentValue: 1000 });
  assert.equal(r.body.goal.status, 'failed');
});

test('stats: expectancy does not count a breakeven as a loss', async () => {
  const b = as('ben');
  await b.del('/api/trades/all');
  await newTrade('ben', { profitLoss: 100 });
  await newTrade('ben', { profitLoss: 0 });
  let s = (await b.get('/api/trades/stats/overview')).body.stats;
  assert.equal(s.profitFactor, null);        // no losses yet
  assert.equal(s.expectancy, '50.00');      // 0.5 × 100 − 0 × 0
  await newTrade('ben', { profitLoss: -50 });
  s = (await b.get('/api/trades/stats/overview')).body.stats;
  assert.equal(Number(s.expectancy), Number((100 / 3 - 50 / 3).toFixed(2)));   // = net ÷ trades
});

test('goals ignore fields a client must not set', async () => {
  const r = await as('ana').post('/api/goals', { title: 'Mine', type: 'custom', targetValue: 10, unit: 'trades', user: users.ben.id, milestones: [{ value: 999 }] });
  assert.equal(r.status, 201);
  assert.equal(String(r.body.goal.user), users.ana.id);
  assert.equal(r.body.goal.milestones.length, 0);
  assert.equal((await as('ben').get(`/api/goals/${r.body.goal._id}`)).status, 404);
});

/* ── Passwords: forgot / reset / change ────────────────────────────────── */


test('forgot password answers the same whether or not the account exists', async () => {
  const unknown = await call('POST', '/api/auth/forgot-password', { body: { email: 'nobody.test@example.studio' } });
  const known = await call('POST', '/api/auth/forgot-password', { body: { email: 'zz.ben.test@example.studio' } });
  assert.equal(unknown.status, 200);
  assert.equal(known.status, 200);
  assert.equal(unknown.body.message, known.body.message);
  const ben = await User.findOne({ email: 'zz.ben.test@example.studio' }).select('+resetPasswordHash +resetPasswordExpires');
  assert.match(ben.resetPasswordHash, /^[a-f0-9]{64}$/);   // a hash is stored, never the token itself
  assert.ok(ben.resetPasswordExpires > Date.now());
});

test('a reset link sets the password once, logs out old sessions, and expires', async () => {
  const email = 'zz.cy.test@example.studio';
  const oldToken = (await signup('cy', email)).token;
  const token = crypto.randomBytes(32).toString('hex');
  const arm = (expires) => User.updateOne({ email }, { resetPasswordHash: crypto.createHash('sha256').update(token).digest('hex'), resetPasswordExpires: expires });

  await arm(Date.now() + 60_000);
  assert.equal((await call('POST', '/api/auth/reset-password', { body: { token, password: 'short' } })).status, 400);
  const ok = await call('POST', '/api/auth/reset-password', { body: { token, password: 'new-password-1' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await call('POST', '/api/auth/reset-password', { body: { token, password: 'new-password-2' } })).status, 400);   // used up

  assert.equal((await call('GET', '/api/trades', { token: oldToken })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email, password: 'password123' } })).status, 401);
  const login = await call('POST', '/api/auth/login', { body: { email, password: 'new-password-1' } });
  assert.equal(login.status, 200);

  await arm(Date.now() - 1000);
  assert.equal((await call('POST', '/api/auth/reset-password', { body: { token, password: 'new-password-3' } })).status, 400);   // expired
  users.cy = { token: login.body.token };
});

test('changing the password in Settings keeps this session and ends the others', async () => {
  const before = users.cy.token;
  const r = await as('cy').put('/api/auth/password', { currentPassword: 'new-password-1', newPassword: 'new-password-9' });
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  assert.equal((await call('GET', '/api/trades', { token: r.body.token })).status, 200);
  assert.equal((await call('GET', '/api/trades', { token: before })).status, 401);
});

/* ── Prop firm accounts ────────────────────────────────────────────────── */

test('prop accounts: create with entries, edit, and only the owner sees them', async () => {
  const a = as('ana');
  const created = await a.post('/api/prop', { firm: 'Acme Futures', size: 50000, kind: 'futures', startDate: '2026-12-01', user: users.ben.id, entries: [{ type: 'payout', amount: 1e6, date: '2026-12-01' }] });
  assert.equal(created.status, 201);
  const acc = created.body.account;
  assert.equal(String(acc.user), users.ana.id);   // user and entries are never taken from the body
  assert.equal(acc.entries.length, 0);
  assert.equal(acc.stage, 'evaluation');

  let r = await a.post(`/api/prop/${acc._id}/entries`, { type: 'fee', amount: '165', date: '2026-12-01' });
  assert.equal(r.status, 201);
  r = await a.post(`/api/prop/${acc._id}/entries`, { type: 'payout', amount: 900, date: '2026-12-20', note: 'First payout' });
  assert.equal(r.body.account.entries.length, 2);

  r = await a.put(`/api/prop/${acc._id}`, { stage: 'funded', status: 'active', kind: '' });
  assert.equal(r.body.account.stage, 'funded');
  assert.equal(r.body.account.kind, null);

  const ben = as('ben');
  assert.equal((await ben.get('/api/prop')).body.accounts.length, 0);
  assert.equal((await ben.put(`/api/prop/${acc._id}`, { firm: 'x' })).status, 404);
  assert.equal((await ben.post(`/api/prop/${acc._id}/entries`, { type: 'fee', amount: 1, date: '2026-12-01' })).status, 404);
  assert.equal((await ben.del(`/api/prop/${acc._id}`)).status, 404);
  assert.equal((await a.get('/api/prop')).body.accounts.length, 1);
});

test('prop accounts: bad input is a 400, bad ids a 404', async () => {
  const a = as('ana');
  assert.equal((await a.post('/api/prop', { firm: '   ' })).status, 400);
  assert.equal((await a.post('/api/prop', { firm: 'X', kind: 'crypto' })).status, 400);
  const acc = (await a.post('/api/prop', { firm: 'Bravo CFD', kind: 'cfd' })).body.account;
  assert.equal((await a.post(`/api/prop/${acc._id}/entries`, { type: 'gift', amount: 5, date: '2026-12-01' })).status, 400);
  assert.equal((await a.post(`/api/prop/${acc._id}/entries`, { type: 'fee', amount: -5, date: '2026-12-01' })).status, 400);
  assert.equal((await a.post(`/api/prop/${acc._id}/entries`, { type: 'fee', amount: 5 })).status, 400);   // no date
  assert.equal((await a.put('/api/prop/not-an-id', { firm: 'x' })).status, 404);
  assert.equal((await a.del(`/api/prop/${acc._id}/entries/not-an-id`)).status, 404);

  const withEntry = (await a.post(`/api/prop/${acc._id}/entries`, { type: 'reset', amount: 80, date: '2026-12-05' })).body.account;
  const r = await a.del(`/api/prop/${acc._id}/entries/${withEntry.entries[0]._id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.account.entries.length, 0);
});

/* ── Launch hardening ──────────────────────────────────────────────────── */

test('sign-ups are refused on the server when closed', async () => {
  process.env.SIGNUPS_OPEN = 'false';
  try {
    const r = await call('POST', '/api/auth/register', { body: { name: 'x', email: 'zz.closed.test@example.com', password: 'password123' } });
    assert.equal(r.status, 403);
    assert.equal((await call('GET', '/api/auth/config')).body.signupsOpen, false);
    assert.equal(await User.countDocuments({ email: 'zz.closed.test@example.com' }), 0);
  } finally { delete process.env.SIGNUPS_OPEN; }
});

test('sign-up gives the same answer for a taken email, and new accounts must confirm first', async () => {
  const taken = await call('POST', '/api/auth/register', { body: { name: 'x', email: 'zz.ana.test@example.studio', password: 'whatever123' } });
  const fresh = await call('POST', '/api/auth/register', { body: { name: 'dee', email: 'zz.dee.test@example.com', password: 'password123' } });
  assert.equal(taken.status, 202);
  assert.equal(fresh.status, 202);
  assert.deepEqual(taken.body, fresh.body);
  assert.equal(await User.countDocuments({ email: 'zz.ana.test@example.studio' }), 1);   // no second account

  // right password, unconfirmed: no token, and a new link replaces the old one
  const before = (await User.findOne({ email: 'zz.dee.test@example.com' }).select('+verifyEmailHash')).verifyEmailHash;
  const login = await call('POST', '/api/auth/login', { body: { email: 'zz.dee.test@example.com', password: 'password123' } });
  assert.equal(login.status, 403);
  assert.equal(login.body.token, undefined);
  const dee = await User.findOne({ email: 'zz.dee.test@example.com' }).select('+verifyEmailHash');
  assert.notEqual(dee.verifyEmailHash, before);

  // the emailed link confirms and logs in, once
  const token = crypto.randomBytes(32).toString('hex');
  await User.updateOne({ _id: dee._id }, { verifyEmailHash: crypto.createHash('sha256').update(token).digest('hex'), verifyEmailExpires: Date.now() + 60_000 });
  const ok = await call('POST', '/api/auth/verify-email', { body: { token } });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/trades', { token: ok.body.token })).status, 200);
  assert.equal((await call('POST', '/api/auth/verify-email', { body: { token } })).status, 400);
});

test('a crafted email that froze the old check is handled at once', async () => {
  const evil = `${'a'.repeat(5000)}@${'a.'.repeat(5000)}!`;
  const t = Date.now();
  const r = await call('POST', '/api/auth/register', { body: { name: 'x', email: evil, password: 'password123' } });
  assert.equal(r.status, 400);
  assert.ok(Date.now() - t < 2000, `took ${Date.now() - t} ms`);
});

test('five wrong passwords lock that email, even from different IPs', async () => {
  const email = 'zz.lock.test@example.com';
  await signup('lock', email);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/login', { body: { email, password: `wrong-${i}-pass` } })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email, password: 'password123' } })).status, 429);
  // an email with no account locks the same way, so the lock reveals nothing
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { body: { email: 'zz.nobody2.test@example.com', password: `wrong-${i}-pass` } });
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'zz.nobody2.test@example.com', password: 'x-password' } })).status, 429);
});

test('changing email and deleting the account need the current password', async () => {
  const me = await signup('eve', 'zz.eve.test@example.com');
  const put = (body) => call('PUT', '/api/auth/profile', { token: me.token, body });
  assert.equal((await put({ name: 'Eve' })).status, 200);                                   // no password needed
  assert.equal((await put({ email: 'zz.eve2.test@example.com' })).status, 400);
  assert.equal((await put({ email: 'zz.eve2.test@example.com', currentPassword: 'nope-nope' })).status, 400);
  assert.equal((await put({ email: 'zz.ana.test@example.studio', currentPassword: 'password123' })).status, 400);   // taken
  const ok = await put({ email: 'zz.eve2.test@example.com', currentPassword: 'password123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, 'zz.eve2.test@example.com');

  assert.equal((await call('DELETE', '/api/auth/account', { token: me.token })).status, 400);
  assert.equal((await call('DELETE', '/api/auth/account', { token: me.token, body: { password: 'wrong-one' } })).status, 400);
  assert.equal((await call('DELETE', '/api/auth/account', { token: me.token, body: { password: 'password123' } })).status, 200);
  assert.equal(await User.countDocuments({ email: 'zz.eve2.test@example.com' }), 0);
});

test('the demo account can read but not change anything', async () => {
  const demo = await signup('demo', 'zz.demo.test@example.com');
  await User.updateOne({ email: 'zz.demo.test@example.com' }, { isDemo: true });
  assert.equal((await call('GET', '/api/trades', { token: demo.token })).status, 200);
  for (const [m, p, body] of [['POST', '/api/trades', { symbol: 'NQ', profitLoss: 1, date: '2026-12-01' }], ['PUT', '/api/auth/password', { currentPassword: 'password123', newPassword: 'hijacked-1' }], ['DELETE', '/api/auth/account', { password: 'password123' }], ['PUT', '/api/auth/preferences', { darkMode: true }], ['POST', '/api/prop', { firm: 'x' }]]) {
    const r = await call(m, p, { token: demo.token, body });
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.body.demo, true);
  }
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'zz.demo.test@example.com', password: 'password123' } })).status, 200);   // still logs in
  assert.deepEqual((await call('GET', '/api/auth/config')).body, { signupsOpen: true, email: true });
  assert.equal((await call('POST', '/api/auth/demo')).status, 404);   // no one-click demo: it's for our own testing
});

test('unknown pages get a 404: JSON for the API, a page for the rest', async () => {
  const api = await call('GET', '/api/nope');
  assert.equal(api.status, 404);
  assert.ok(api.body.message);
  const page = await call('GET', '/no-such-page');
  assert.equal(page.status, 404);
  assert.match(page.body.toString(), /page not found/);
});

test('trades reject huge numbers and silly dates, on create and on edit', async () => {
  const a = as('ana');
  assert.equal((await a.post('/api/trades', { symbol: 'NQ', date: '2026-12-01', profitLoss: 1e12 })).status, 400);
  assert.equal((await a.post('/api/trades', { symbol: 'NQ', date: '1970-01-01', profitLoss: 10 })).status, 400);
  assert.equal((await a.post('/api/trades', { symbol: 'NQ', date: '2099-01-01', profitLoss: 10 })).status, 400);
  const bad = await a.post('/api/trades', { symbol: 'NQ', date: '2026-12-01', profitLoss: 10, entryPrice: 5e9 });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /too large/);
  assert.doesNotMatch(bad.body.message, /Path|`/);
  const t = await newTrade('ana');
  assert.equal((await a.put(`/api/trades/${t._id}`, { profitLoss: 1e12 })).status, 400);
  const future = await a.put(`/api/trades/${t._id}`, { date: '2099-01-01' });
  assert.equal(future.status, 400);
  assert.match(future.body.message, /between 1990 and today/);
  const after = (await a.get('/api/trades')).body.trades.find((x) => x._id === t._id);
  assert.equal(after.profitLoss, 100);
});

test('a trade can be linked to your own prop account only, and deleting the account unlinks it', async () => {
  const a = as('ana'), ben = as('ben');
  const acc = (await a.post('/api/prop', { firm: 'Link Futures', size: 50000, kind: 'futures' })).body.account;
  const bens = (await ben.post('/api/prop', { firm: 'Not yours' })).body.account;
  let r = await a.post('/api/trades', { symbol: 'NQ', profitLoss: 120, date: '2026-12-02', propAccount: acc._id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.trade._id;
  assert.equal(r.body.trade.propAccount, acc._id);
  assert.equal((await a.post('/api/trades', { symbol: 'NQ', profitLoss: 1, date: '2026-12-02', propAccount: bens._id })).status, 400);
  assert.equal((await a.put(`/api/trades/${id}`, { propAccount: bens._id })).status, 400);
  assert.equal((await a.put(`/api/trades/${id}`, { propAccount: 'not-an-id' })).status, 400);
  assert.equal((await a.del(`/api/prop/${acc._id}`)).status, 200);
  const after = (await a.get('/api/trades')).body.trades.find((t) => t._id === id);
  assert.equal(after.propAccount, null);
  assert.equal(after.isEval, true);   // an evaluation account's trades stay eval money after it's deleted
});

test('without email (production, no Resend key): sign-up logs straight in with a recovery code that resets the password once', async () => {
  const env = { NODE_ENV: process.env.NODE_ENV, RESEND_API_KEY: process.env.RESEND_API_KEY };
  process.env.NODE_ENV = 'production'; delete process.env.RESEND_API_KEY;
  try {
    assert.equal((await call('GET', '/api/auth/config')).body.email, false);
    const email = 'zz.nomail.test@example.studio';
    const r = await call('POST', '/api/auth/register', { body: { name: 'Nomail', email, password: 'password123', tradingExperience: 'beginner' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal((await call('GET', '/api/auth/me', { token: r.body.token })).status, 200);
    assert.equal((await call('POST', '/api/auth/register', { body: { name: 'Again', email, password: 'password123', tradingExperience: 'beginner' } })).status, 409);

    const recover = (code, password = 'newpass456') => call('POST', '/api/auth/recover', { body: { email, code, password } });
    assert.equal((await recover('AAAA-BBBB-CCCC')).status, 400);
    const ok = await recover(r.body.recoveryCode.toLowerCase().replace(/-/g, ' '));   // typed loosely still works
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.notEqual(ok.body.recoveryCode, r.body.recoveryCode);
    assert.equal((await recover(r.body.recoveryCode)).status, 400);                    // one use only
    assert.equal((await call('GET', '/api/auth/me', { token: r.body.token })).status, 401);   // old sessions end
    const login = await call('POST', '/api/auth/login', { body: { email, password: 'newpass456' } });
    assert.equal(login.status, 200);

    const regen = (password) => call('POST', '/api/auth/recovery-code', { token: login.body.token, body: { password } });
    assert.equal((await regen('wrong-password')).status, 400);   // 400, not 401: a 401 logs the page out
    const fresh = await regen('newpass456');
    assert.equal(fresh.status, 200);
    assert.equal((await recover(ok.body.recoveryCode)).status, 400);                    // replaced code stops working
    assert.equal((await recover(fresh.body.recoveryCode, 'third789x')).status, 200);
    const last = await call('POST', '/api/auth/login', { body: { email, password: 'third789x' } });
    const me = await call('GET', '/api/auth/me', { token: last.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.recoveryHash, undefined);                                 // never sent out
  } finally {
    process.env.NODE_ENV = env.NODE_ENV; if (env.NODE_ENV === undefined) delete process.env.NODE_ENV;
    if (env.RESEND_API_KEY !== undefined) process.env.RESEND_API_KEY = env.RESEND_API_KEY;
  }
});

test('trades on an evaluation account are marked isEval (kept when the account is funded later); sessions are your own words', async () => {
  const a = as('ana');
  const ev = (await a.post('/api/prop', { firm: 'Eval Co', size: 50000, stage: 'evaluation' })).body.account;
  const fu = (await a.post('/api/prop', { firm: 'Funded Co', size: 50000, stage: 'funded' })).body.account;
  const t = (await a.post('/api/trades', { symbol: 'NQ', profitLoss: 300, date: '2026-12-03', propAccount: ev._id, notes: { session: '  London open ' } })).body.trade;
  assert.equal(t.isEval, true);
  assert.equal(t.session, 'London open');
  assert.equal((await a.put(`/api/prop/${ev._id}`, { stage: 'funded' })).status, 200);
  const still = (await a.get('/api/trades')).body.trades.find((x) => x._id === t._id);
  assert.equal(still.isEval, true);                                                    // eval money stays eval money
  assert.equal((await a.put(`/api/trades/${t._id}`, { propAccount: ev._id, profitLoss: 310 })).body.trade.isEval, true);   // re-saving the same link keeps it
  assert.equal((await a.put(`/api/trades/${t._id}`, { propAccount: fu._id })).body.trade.isEval, false);
  assert.equal((await a.put(`/api/trades/${t._id}`, { propAccount: null })).body.trade.isEval, false);
  // An eval with no prop account set up: the trade's own flag
  assert.equal((await a.put(`/api/trades/${t._id}`, { propAccount: null, isEval: true })).body.trade.isEval, true);
  assert.equal((await a.post('/api/trades', { symbol: 'ES', profitLoss: -50, date: '2026-12-04', isEval: true })).body.trade.isEval, true);
  assert.equal((await a.post('/api/trades', { symbol: 'ES', profitLoss: -50, date: '2026-12-04', isEval: 'yes' })).body.trade.isEval, false);
  assert.equal((await a.put(`/api/trades/${t._id}`, { notes: { session: 'x'.repeat(41) } })).body.trade.session, null);   // too long: cleared, not an error

  const s = await a.post('/api/settings/items', { kind: 'session', name: 'London open' });
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.settings.sessions, ['London open']);
  assert.equal((await a.post('/api/settings/items', { kind: 'session', name: 'y'.repeat(41) })).status, 400);
  assert.equal((await a.post('/api/settings/items', { kind: 'nope', name: 'x' })).status, 400);
});

test('the site\'s own pages may call the API whatever ALLOWED_ORIGINS says; other sites may not', async () => {
  const login = (origin) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Forwarded-For': randomIp(), 'X-Forwarded-Proto': 'https' }, body: JSON.stringify({ email: 'nobody@example.com', password: 'x' }) });
  assert.equal((await login(base)).status, 401);                               // reached the route: wrong password, not blocked
  assert.equal((await login('https://evil.example')).status, 500);             // blocked before the route
  assert.equal((await login('http://localhost:5000/')).status, 401);           // a listed origin with a trailing slash still matches
});
