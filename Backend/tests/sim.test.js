// The /simulator engine: drawdown rules and outcomes on hand-made days
const test = require('node:test');
const assert = require('node:assert/strict');
const mod = require('../../Frontend/frontend/src/HTML/js/sim-engine.js');   // that folder is an ES-module package, so the file sets globalThis.TNSim instead
const { prepare, draws, simulate } = mod.prepare ? mod : globalThis.TNSim;

const rules = { size: 50000, target: 3000, maxDD: 2000, type: 'fixed', dailyLimit: 0, maxDays: 30 };
const one = (days, r, risk = 1000) => simulate(days, r, risk, new Uint32Array(r.maxDays), 1);   // always day 0

test('1R is the average loss, and trades are grouped by day', () => {
  const p = prepare([{ date: '2026-12-01T00:00:00Z', profitLoss: -100 }, { date: '2026-12-01T00:00:00Z', profitLoss: 300 }, { date: '2026-12-02', profitLoss: -300 }]);
  assert.equal(p.avgLoss, 200);
  assert.deepEqual(p.days, [[-0.5, 1.5], [-1.5]]);
  assert.equal(p.winRate, 1 / 3);
});

test('target, fixed floor, daily limit and running out of days', () => {
  assert.equal(one([[1]], rules).pass, 1);                                    // +1000 a day reaches +3000 on day 3
  assert.equal(one([[1]], rules).medianDays, 3);
  assert.equal(one([[-1]], rules).blown, 1);                                  // −2000 by day 2
  assert.equal(one([[0.05]], rules).out, 1);                                  // +50 a day only reaches +1500 in 30 days
  assert.equal(one([[-0.6]], { ...rules, dailyLimit: 500 }).blown, 1);        // −600 in one day breaks a 500 limit
});

test('the end-of-day floor trails the best close and stops at the start balance', () => {
  const two = { ...rules, maxDays: 2 };
  const seq = (days, r) => simulate(days, r, 1000, Uint32Array.from([0, 1]), 1);   // day 0, then day 1
  // Up 1500 and close there, then lose 2100: only a floor that trailed the close is hit
  const upThenDown = [[1.5], [-2.1]];
  assert.equal(seq(upThenDown, { ...two, type: 'fixed' }).out, 1);
  assert.equal(seq(upThenDown, { ...two, type: 'eod' }).blown, 1);
  // Up 1500 then back 2000 inside one day: the close never rose, so the floor didn't either
  assert.equal(seq([[1.5, -2], [0]], { ...two, type: 'eod' }).out, 1);
  // Up 4000 (floor would be 52000) then down 3500 to 50500: the floor stopped at 50000
  assert.equal(seq([[4], [-3.5]], { ...two, target: 10000, type: 'eod' }).out, 1);
});

test('the same picks give the same answer, and more risk blows more accounts', () => {
  const days = [[1], [-1], [0.5, -0.5], [-0.3]];
  const picks = draws(days.length, 500, 30, (() => { let s = 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; })());
  const a = simulate(days, rules, 300, picks, 500), b = simulate(days, rules, 300, picks, 500);
  assert.deepEqual(a, b);
  assert.ok(simulate(days, rules, 1500, picks, 500).blown > simulate(days, rules, 150, picks, 500).blown);
});

test('keep returns that many runs trade by trade, ending where the run ended', () => {
  const r = simulate([[1, 1], [-1]], rules, 1000, Uint32Array.from([0, 0, ...new Array(28).fill(1)]), 1, 1);
  assert.equal(r.paths.length, 1);
  assert.deepEqual(r.paths[0], { end: 'pass', days: 2, pts: [50000, 51000, 52000, 53000] });   // +1000 ×3 hits the 3,000 target on day 2
  assert.equal(simulate([[1]], rules, 1000, new Uint32Array(30), 1).paths.length, 0);           // nothing kept by default
});
