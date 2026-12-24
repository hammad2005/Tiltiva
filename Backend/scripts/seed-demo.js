/**
 * scripts/seed-demo.js — fill a separate demo account with ~4 months of realistic trades.
 *
 *   cd Backend && npm run seed:demo        (log in as demo@example.com / demo1234)
 *
 * Safe to rerun: it wipes and rebuilds ONLY the demo account (its trades, chart images, goals, settings).
 * No other account is read or changed. Refuses to run against a non-local database
 * unless you pass --allow-remote. The demo account is read-only (isDemo); it is for our own testing, not a public link.
 *
 * The data has patterns built in so every Analytics table has something to say:
 * ORB / Gap and go pay in trending markets, the fades pay in ranging ones, volatile days hurt,
 * calm / disciplined trades beat impulsive ones, mornings beat middays, Fridays are weak,
 * and "Moved stop" / "Revenge trade" losses are the expensive ones.
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const User = require('../models/User');
const Trade = require('../models/Trade');
const Goal = require('../models/Goal');
const UserSettings = require('../models/UserSettings');
const Screenshot = require('../models/Screenshot');
const PropAccount = require('../models/PropAccount');

const EMAIL = 'demo@example.com';
const PASSWORD = 'demo1234';
const URI = process.env.MONGODB_URI;

if (!URI) { console.error('MONGODB_URI is not set in Backend/.env'); process.exit(1); }
const local = /^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(URI);
if (!local && !process.argv.includes('--allow-remote')) {
  console.error('MONGODB_URI is not a local database. This script deletes and rebuilds the demo account,');
  console.error('so it only runs on a remote database if you pass --allow-remote.');
  process.exit(1);
}

// Seeded random numbers: the same data every run
let seed = 20261223;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const between = (a, b) => a + rnd() * (b - a);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (pairs) => { let x = rnd() * pairs.reduce((s, [, w]) => s + w, 0); for (const [v, w] of pairs) if ((x -= w) <= 0) return v; return pairs[0][0]; };
const round = (n, dp) => Math.round(n * 10 ** dp) / 10 ** dp;

// Symbol: starting price, typical stop distance, $ per point per unit, price decimals, size step
const SYMBOLS = {
  NQ:     { price: 20400, stop: [7, 13],          pv: 20,     dp: 2, unit: 1 },
  ES:     { price: 5850,  stop: [3, 5],            pv: 50,     dp: 2, unit: 1 },
  AAPL:   { price: 228,   stop: [0.6, 1.8],       pv: 1,      dp: 2, unit: 10 },
  TSLA:   { price: 335,   stop: [1.5, 5],         pv: 1,      dp: 2, unit: 5 },
  NVDA:   { price: 138,   stop: [0.6, 1.8],       pv: 1,      dp: 2, unit: 10 },
  SPY:    { price: 590,   stop: [0.6, 1.6],       pv: 1,      dp: 2, unit: 10 },
  EURUSD: { price: 1.0840, stop: [0.0010, 0.0025], pv: 100000, dp: 5, unit: 0.1 },
  GBPUSD: { price: 1.2710, stop: [0.0012, 0.0030], pv: 100000, dp: 5, unit: 0.1 },
};
const SYMBOL_WEIGHTS = [['NQ', 6], ['ES', 3], ['AAPL', 2], ['TSLA', 2], ['NVDA', 2], ['SPY', 1], ['EURUSD', 2], ['GBPUSD', 2]];

const SETUPS = ['ORB breakout', 'Pullback', 'VWAP fade', 'Gap and go', 'Range fade'];
// Win-chance edge of each setup in each market condition
const EDGE = {
  'ORB breakout': { trending: 0.18, ranging: -0.15, volatile: -0.08, calm: -0.08 },
  'Gap and go':   { trending: 0.12, ranging: -0.12, volatile: -0.04, calm: -0.10 },
  'Pullback':     { trending: 0.12, ranging: 0.00,  volatile: -0.10, calm: 0.02 },
  'VWAP fade':    { trending: -0.15, ranging: 0.16, volatile: -0.06, calm: 0.06 },
  'Range fade':   { trending: -0.18, ranging: 0.15, volatile: -0.10, calm: 0.10 },
};
const GOOD = ['calm', 'disciplined', 'confident'];
const BAD = ['impulsive', 'greedy', 'anxious', 'fearful'];
const SESSION_EDGE = { 'pre-market': -0.02, morning: 0.08, midday: -0.14, afternoon: -0.02, 'power-hour': -0.05 };
// Saved under the names a trader would type (sessions are the user's own words now)
const SESSION_NAME = { 'pre-market': 'Pre-market', morning: 'NY open', midday: 'Midday', afternoon: 'Afternoon', 'power-hour': 'Power hour' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_EDGE = { Monday: 0, Tuesday: 0.07, Wednesday: 0.04, Thursday: 0, Friday: -0.14 };

const RIGHT = {
  win: ['Waited for the retest and took the planned exit.', 'Sized right and let it run to target.', 'Read the market type first, then picked the setup.', 'Stayed patient through the pullback.', 'Clean entry on confirmation, no hesitation.'],
  loss: ['Stop was where it should be; small loss.', 'Took the stop without moving it.', 'Setup was valid, just did not work.'],
};
const WRONG = {
  'Moved stop': 'Moved my stop when it got close and turned a 1R loss into a big one.',
  'Revenge trade': 'Jumped straight back in after the last loss to make it back.',
  'Chased entry': 'Chased the move instead of waiting for my level.',
  'No retest': 'Entered on the first break without waiting for a retest.',
  'Oversized': 'Doubled my size because I felt sure. Hurt twice as much.',
  'Early exit': 'Took profit early out of nerves; it ran to my target without me.',
  '': 'Market chopped through my level. Nothing to fix.',
};

// The demo's own rules, and when a trade breaks each one. Worked out from the trade itself
// (no extra random numbers), so the tuned win rate and P&L above stay the same.
const RULES = {
  'Stop goes in before entry, and stays there': (x) => x.mistake === 'Moved stop',
  'Risk 1% or less per trade': (x) => x.oversized,
  'No new trades after 2 losses in a day': (x) => x.lossesToday >= 2,
  'Max 2 trades a day': (x) => x.k >= 2,
  'Wait for the level, never chase': (x) => x.mistake === 'Chased entry',
  'Only A+ setups on volatile days': (x) => x.market === 'volatile' && !x.calm && x.setup !== 'Pullback',
};

function buildTrades(userId) {
  const prices = Object.fromEntries(Object.entries(SYMBOLS).map(([s, v]) => [s, v.price]));
  const trades = [];
  const today = new Date();
  const start = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - 120));

  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = DAYS[d.getUTCDay()];
    if (day === 'Sunday' || day === 'Saturday') continue;
    if (rnd() < 0.22) continue;                                       // days off
    const market = weighted([['trending', 35], ['ranging', 35], ['volatile', 18], ['calm', 12]]);
    const count = weighted([[1, 35], [2, 40], [3, 25]]);
    let lostEarlier = false, lossesToday = 0;

    for (let k = 0; k < count; k++) {
      const symbol = weighted(SYMBOL_WEIGHTS);
      const S = SYMBOLS[symbol];
      prices[symbol] *= 1 + between(-0.012, 0.013);                   // slow random walk
      const setup = pick(SETUPS);
      const session = k === 0 ? weighted([['pre-market', 10], ['morning', 55], ['midday', 20], ['afternoon', 10], ['power-hour', 5]])
                              : weighted([['morning', 25], ['midday', 35], ['afternoon', 25], ['power-hour', 15]]);
      const revenge = lostEarlier && rnd() < 0.45;
      const calm = !revenge && rnd() < 0.66;
      const emotionBefore = revenge ? pick(['impulsive', 'greedy']) : calm ? pick(GOOD) : pick(BAD);
      const oversized = !calm && rnd() < 0.25;

      let p = 0.56 + EDGE[setup][market] * 1.3 + SESSION_EDGE[session] + DAY_EDGE[day] + (calm ? 0.1 : -0.18) + (revenge ? -0.12 : 0);
      p = Math.min(0.82, Math.max(0.15, p));
      const outcome = rnd() < 0.05 ? 'even' : rnd() < p ? 'win' : 'loss';

      const plannedRR = pick([1.5, 2, 2, 2.5, 3]);
      let r, mistake = '';
      if (outcome === 'win') {
        const early = rnd() < 0.22;
        r = early ? round(between(0.6, plannedRR * 0.7), 2) : rnd() < 0.55 ? plannedRR : round(between(1, plannedRR), 2);
        if (early) mistake = 'Early exit';   // oversized wins go untagged, as they do in real journals
      } else if (outcome === 'loss') {
        const moved = !calm && rnd() < 0.4;
        r = moved ? -round(between(1.5, 2.6), 2) : rnd() < 0.2 ? -round(between(0.3, 0.8), 2) : -1;
        mistake = moved ? 'Moved stop' : revenge ? 'Revenge trade' : oversized ? 'Oversized'
          : rnd() < 0.45 ? pick(['Chased entry', 'No retest']) : '';
      } else r = 0;

      const dir = rnd() < 0.56 ? 1 : -1;
      const entry = round(prices[symbol], S.dp);
      const dist = between(...S.stop);
      const stop = round(entry - dir * dist, S.dp);
      const target = round(entry + dir * dist * plannedRR, S.dp);
      const exit = round(entry + dir * dist * r, S.dp);
      const riskUsd = between(140, 260) * (oversized ? 2 : 1);
      const size = Math.max(S.unit, round(Math.round(riskUsd / (dist * S.pv) / S.unit) * S.unit, 2));
      const profitLoss = round((exit - entry) * dir * S.pv * size, 2);

      const withPlan = rnd() > 0.12;                                   // some trades logged without prices
      const conf = rnd() < 0.08 ? null : Math.round(Math.min(10, Math.max(1, (calm ? 7 : 4.5) + between(-2, 2) + (outcome === 'win' ? 0.5 : 0))));
      trades.push({
        user: userId,
        symbol,
        date: new Date(d),
        tradingDay: day,
        direction: dir === 1 ? 'long' : 'short',
        session: SESSION_NAME[session],
        model: setup,
        shares: size,
        profitLoss,
        result: profitLoss > 0 ? 'win' : profitLoss < 0 ? 'loss' : 'breakeven',
        riskRewardRatio: `1:${plannedRR}`,
        ...(withPlan && { entryPrice: entry, exitPrice: exit, stopLoss: stop, takeProfit: target }),
        ...(rnd() > 0.08 && { marketCondition: market }),
        confidenceLevel: conf,
        emotionBefore,
        emotionAfter: profitLoss > 0 ? pick(['satisfied', 'proud', 'relieved']) : profitLoss < 0 ? pick(['frustrated', 'disappointed', 'regretful', 'angry']) : 'neutral',
        mistakeTag: mistake ? [mistake] : [],
        brokenRules: Object.keys(RULES).filter((rule) => RULES[rule]({ mistake, oversized, lossesToday, k, market, calm, setup })),
        whatWentRight: profitLoss >= 0 ? pick(RIGHT.win) : rnd() < 0.5 ? pick(RIGHT.loss) : '',
        whatWentWrongI: mistake || profitLoss < 0 ? WRONG[mistake] : '',
      });
      if (profitLoss < 0) { lostEarlier = true; lossesToday++; }
    }
  }
  return trades;
}

function buildGoals(userId, trades) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const lastMonthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1));
  const monthEnd = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0));
  const since = (from, to = now) => trades.filter((t) => t.date >= from && t.date < to);
  const net = (ts) => round(ts.reduce((s, t) => s + t.profitLoss, 0), 2);
  const thisMonth = since(monthStart);
  const last30 = since(new Date(now - 30 * 864e5));
  const winRate = last30.length ? round((last30.filter((t) => t.result === 'win').length / last30.length) * 100, 1) : 0;
  const days = {};
  since(new Date(Date.UTC(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1))).forEach((t) => { const k = t.date.toISOString().slice(0, 10); days[k] = (days[k] || 0) + t.profitLoss; });
  const greenDays = Object.values(days).filter((v) => v > 0).length;
  const lastMonthNet = net(since(lastMonthStart, monthStart));
  const quarterStart = new Date(Date.UTC(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1));
  const quarterEnd = new Date(Date.UTC(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 + 3, 0));
  const monthName = (d) => d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });

  return [
    { title: `${monthName(monthStart)} profit`, description: 'Net P&L for the month.', type: 'profit', targetValue: 3000, currentValue: net(thisMonth), unit: 'dollar', startDate: monthStart, targetDate: monthEnd, status: 'active', autoTrack: true },
    { title: 'Win rate above 60%', description: 'Counted from the journal, starting 30 days ago.', type: 'winRate', targetValue: 60, currentValue: winRate, unit: 'percent', startDate: new Date(now - 30 * 864e5), status: 'active', autoTrack: true },
    { title: '35 green days this quarter', type: 'consistency', targetValue: 35, currentValue: greenDays, unit: 'days', startDate: quarterStart, targetDate: quarterEnd, status: 'active', autoTrack: true },
    { title: 'No moved stops for a month', description: 'Paused while I work on the stop routine.', type: 'custom', targetValue: 20, currentValue: 6, unit: 'trades', status: 'paused' },
    lastMonthNet > 0
      ? { title: `${monthName(lastMonthStart)} profit`, type: 'profit', targetValue: Math.max(500, Math.floor(lastMonthNet / 500) * 500), currentValue: lastMonthNet, unit: 'dollar', startDate: lastMonthStart, targetDate: new Date(monthStart - 864e5), status: 'completed', completedDate: new Date(monthStart - 864e5) }
      : { title: `${monthName(lastMonthStart)} profit`, type: 'profit', targetValue: 1500, currentValue: lastMonthNet, unit: 'dollar', startDate: lastMonthStart, targetDate: new Date(monthStart - 864e5), status: 'failed' },
  ].map((g) => ({ user: userId, ...g }));
}

// A few prop accounts: two failed evaluations, one passed and paying, one funded, one running
function buildProp(userId) {
  const ago = (days) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - days); return d; };
  const acc = (firm, label, size, kind, stage, status, start, entries) =>
    ({ user: userId, firm, label, size, kind, stage, status, startDate: ago(start), entries: entries.map(([type, amount, days, note]) => ({ type, amount, date: ago(days), note })) });
  return [
    acc('Summit Futures', '50K eval #1', 50000, 'futures', 'evaluation', 'failed', 130, [['fee', 167, 130], ['reset', 85, 116, 'Hit trailing drawdown on a Friday'], ['data', 39, 104]]),
    acc('Summit Futures', '50K eval #2', 50000, 'futures', 'funded', 'active', 104, [['fee', 167, 104], ['activation', 130, 62], ['data', 39, 60], ['payout', 1450, 31, 'First payout'], ['data', 39, 30], ['payout', 1900, 9]]),
    acc('Summit Futures', '100K eval', 100000, 'futures', 'evaluation', 'failed', 70, [['fee', 297, 70]]),
    acc('Meridian Capital', '50K two-step', 50000, 'cfd', 'funded', 'active', 75, [['fee', 345, 75], ['payout', 980, 14, 'Refunded fee included']]),
    acc('Meridian Capital', '100K two-step', 100000, 'cfd', 'evaluation', 'active', 12, [['fee', 540, 12]]),
  ];
}

(async () => {
  await mongoose.connect(URI);
  try {
    // A connection string with no database name lands in "test": refuse rather than seed the wrong place
    if (!local && mongoose.connection.name === 'test') throw new Error('The connection string has no database name. Add /tiltiva before the ? in it.');
    console.log(`Database: ${mongoose.connection.name}${local ? ' (local)' : ' (remote)'}`);
    const old = await User.findOne({ email: EMAIL });
    if (old) {
      await Promise.all([Trade.deleteMany({ user: old._id }), Goal.deleteMany({ user: old._id }), UserSettings.deleteMany({ user: old._id }), Screenshot.deleteMany({ user: old._id }), PropAccount.deleteMany({ user: old._id })]);
      await User.deleteOne({ _id: old._id });
    }
    const user = await User.create({ name: 'Demo Trader', email: EMAIL, password: PASSWORD, isDemo: true, emailVerified: true, tradingExperience: 'intermediate', bio: 'Index futures and FX, mostly the New York open.' });

    const trades = buildTrades(user._id);
    await Trade.insertMany(trades);
    await Goal.insertMany(buildGoals(user._id, trades));
    const accounts = await PropAccount.insertMany(buildProp(user._id));
    // The funded futures account holds the NQ and ES trades since it started, and the
    // CFD account the FX ones, so the simulator can replay one account
    const futures = accounts.find((x) => x.label === '50K eval #2'), cfd = accounts.find((x) => x.label === '50K two-step');
    await Trade.updateMany({ user: user._id, symbol: { $in: ['NQ', 'ES'] }, date: { $gte: futures.startDate } }, { propAccount: futures._id });
    await Trade.updateMany({ user: user._id, symbol: { $in: ['EURUSD', 'GBPUSD'] }, date: { $gte: cfd.startDate } }, { propAccount: cfd._id });
    // The newest FX trades are on the running evaluation: practice money, shown apart from real P&L
    const evalAcc = accounts.find((x) => x.label === '100K two-step');
    await Trade.updateMany({ user: user._id, symbol: { $in: ['EURUSD', 'GBPUSD'] }, date: { $gte: evalAcc.startDate } }, { propAccount: evalAcc._id, isEval: true });
    await UserSettings.create({ user: user._id, customModels: SETUPS, customMistakeTags: Object.keys(WRONG).filter(Boolean), rules: Object.keys(RULES), sessions: Object.values(SESSION_NAME) });

    const total = round(trades.reduce((s, t) => s + t.profitLoss, 0), 2);
    const won = trades.filter((t) => t.result === 'win').length;
    console.log(`Demo account ready: ${trades.length} trades, ${Math.round((won / trades.length) * 100)}% won, net ${total >= 0 ? '+' : ''}$${total.toFixed(2)}, 5 goals, 5 prop accounts.`);
    console.log(`Log in with ${EMAIL} / ${PASSWORD}${local ? ` at http://localhost:${process.env.PORT || 5000}/login` : ' on the live site'}`);
  } finally {
    await mongoose.disconnect();
  }
})().catch((e) => { console.error(e); process.exit(1); });
