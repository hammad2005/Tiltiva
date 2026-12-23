/**
 * tests/api.test.js — API tests against a real (local) MongoDB.
 *
 * Run:  npm test          (needs Docker Mongo running on localhost:27017)
 *
 * Uses its own database, tradenotion_test, and drops it at the end, so it never
 * touches your journal. TEST_MONGODB_URI overrides the address; it must be local
 * and its database name must contain "test", or the run stops before connecting.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const TEST_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/tradenotion_test';
if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(TEST_URI) || !/\/[^/?]*test[^/?]*(\?|$)/.test(TEST_URI)) {
  throw new Error(`Refusing to run tests against ${TEST_URI}: use a local database whose name contains "test"`);
}

const app = require('../server');
const Screenshot = require('../models/Screenshot');

let server, base;
const users = {};   // name → { token, id }

async function call(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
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
});
const newTrade = (who, extra = {}) => as(who).post('/api/trades', { symbol: 'NQ', date: '2026-12-14', direction: 'long', profitLoss: 100, ...extra }).then((r) => r.body.trade);

// Smallest valid PNG header bytes: enough for the server's magic-byte check
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

before(async () => {
  await mongoose.connect(TEST_URI);
  await mongoose.connection.dropDatabase();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  for (const name of ['ana', 'ben']) {
    const r = await call('POST', '/api/auth/register', { body: { name, email: `zz.${name}.test@example.studio`, password: 'password123', tradingExperience: 'beginner' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    users[name] = { token: r.body.token, id: r.body.user.id };
  }
});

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

test('bad enum values are dropped on create and update', async () => {
  const t = await newTrade('ana', { marketCondition: 'sideways', notes: { emotionBefore: 'CALM', emotionAfter: 'ecstatic', session: 'lunch' } });
  assert.equal(t.emotionBefore, 'calm');
  assert.equal(t.emotionAfter, null);
  assert.equal(t.session, null);
  assert.equal(t.marketCondition, undefined);
  const u = (await as('ana').put(`/api/trades/${t._id}`, { notes: { emotionBefore: 'nope', session: 'Morning' } })).body.trade;
  assert.equal(u.emotionBefore, null);
  assert.equal(u.session, 'morning');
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

test('goals ignore fields a client must not set', async () => {
  const r = await as('ana').post('/api/goals', { title: 'Mine', type: 'custom', targetValue: 10, unit: 'trades', user: users.ben.id, milestones: [{ value: 999 }] });
  assert.equal(r.status, 201);
  assert.equal(String(r.body.goal.user), users.ana.id);
  assert.equal(r.body.goal.milestones.length, 0);
  assert.equal((await as('ben').get(`/api/goals/${r.body.goal._id}`)).status, 404);
});

/* ── Passwords: forgot / reset / change ────────────────────────────────── */

const crypto = require('node:crypto');
const User = require('../models/User');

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
  const reg = await call('POST', '/api/auth/register', { body: { name: 'cy', email, password: 'password123' } });
  const oldToken = reg.body.token;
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
