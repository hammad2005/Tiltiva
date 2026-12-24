/*
 * sim-engine.js — the prop challenge Monte Carlo behind /simulator. No DOM, so the
 * backend tests can load it too (Backend/tests/sim.test.js).
 *
 * Method: your trades are grouped into the days you traded. Each run builds a challenge
 * by drawing whole days at random (with replacement) and replaying their trades in order,
 * each resized so 1R (your average loss) costs `risk` dollars. A run ends at the profit
 * target (passed), the drawdown floor or daily loss limit (blown), or the last day (ran out).
 *
 * Drawdown types:
 *   fixed     floor = size − maxDD, never moves (CFD style)
 *   eod       floor trails the highest end-of-day balance by maxDD (futures)
 * Trailing floors stop rising once they reach the starting balance, as most firms do.
 *
 * simulate(..., keep) also returns the first `keep` runs trade by trade, for the chart:
 * paths: [{ end: 'pass' | 'blown' | 'out', days, pts: [balance at start, after each trade…] }]
 */
(function (root) {
  // Whole days of R multiples, oldest first. Trades: [{ date, profitLoss }]
  function prepare(trades) {
    const losses = trades.filter((t) => t.profitLoss < 0);
    const avgLoss = losses.length ? -losses.reduce((s, t) => s + t.profitLoss, 0) / losses.length : 0;
    const byDay = new Map();
    trades.forEach((t) => {
      const k = String(t.date).slice(0, 10);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(avgLoss ? t.profitLoss / avgLoss : 0);
    });
    const wins = trades.filter((t) => t.profitLoss > 0);
    return {
      days: [...byDay.values()],
      trades: trades.length,
      avgLoss,
      avgWin: wins.length ? wins.reduce((s, t) => s + t.profitLoss, 0) / wins.length : 0,
      winRate: trades.length ? wins.length / trades.length : 0,
    };
  }

  // One random sequence of day picks per run, shared by every risk level so they compare fairly
  function draws(nDays, runs, maxDays, rand = Math.random) {
    const out = new Uint32Array(runs * maxDays);
    for (let i = 0; i < out.length; i++) out[i] = Math.floor(rand() * nDays);
    return out;
  }

  function simulate(days, rules, risk, picks, runs, keep = 0) {
    const { size, target, maxDD, type, dailyLimit, maxDays } = rules;
    let pass = 0, blown = 0, out = 0;
    const passDays = [], paths = [];
    for (let r = 0; r < runs; r++) {
      let bal = size, peak = size, floor = size - maxDD, end = null, d = 0;
      const pts = r < keep ? [bal] : null;
      while (d < maxDays && !end) {
        const day = days[picks[r * maxDays + d]];
        d++;
        const open = bal;
        for (let i = 0; i < day.length; i++) {
          bal += day[i] * risk;
          if (pts) pts.push(bal);
          if (bal <= floor || (dailyLimit > 0 && open - bal >= dailyLimit)) { end = 'blown'; break; }
          if (bal >= size + target) { end = 'pass'; break; }
        }
        if (!end && type === 'eod' && bal > peak) { peak = bal; floor = Math.max(floor, Math.min(peak - maxDD, size)); }
      }
      if (end === 'pass') { pass++; passDays.push(d); } else if (end === 'blown') blown++; else out++;
      if (pts) paths.push({ end: end || 'out', days: d, pts });
    }
    passDays.sort((a, b) => a - b);
    return { pass: pass / runs, blown: blown / runs, out: out / runs, medianDays: passDays.length ? passDays[Math.floor(passDays.length / 2)] : null, paths };
  }

  const api = { prepare, draws, simulate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TNSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
