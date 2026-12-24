/*
 * simulator.js — /simulator. Reads the challenge rules from the form, runs the engine
 * (sim-engine.js) on the chosen trades at the chosen risk and at a ladder of other risk
 * sizes, and shows how the runs ended. Runs when the Run button (or Enter, or a risk row)
 * is pressed; changing a rule greys out the old results until the next run. Nothing is saved.
 */
const $ = (id) => document.getElementById(id);
const { esc, money } = TN;
const RUNS = 2000, MIN_TRADES = 30, MIN_DAYS = 10, NO_LIMIT_DAYS = 250, SHOW = 60;   // SHOW: runs drawn on the chart
// Typical rules as a share of the account: futures evals ~6% target / ~4% trailing; CFD phase 1 ~8% / 10% fixed / 5% daily
const PRESETS = { eod: [0.06, 0.04, 0], fixed: [0.08, 0.10, 0.05] };

let trades = [], accounts = [];
const whole = (n) => money(n, { sign: false }).replace(/\.00$/, '');
const pct = (x) => `${Math.round(x * 100)}%`;
const share = (n, size) => `${((n / size) * 100).toFixed(2).replace(/\.?0+$/, '')}%`;

function preset() {
  const [t, dd, daily] = PRESETS[$('ddType').value], size = Number($('size').value) || 50000;
  $('target').value = Math.round(size * t);
  $('maxDD').value = Math.round(size * dd);
  $('daily').value = Math.round(size * daily);
}

const pool = () => { const id = $('source').value; return id ? trades.filter((t) => t.propAccount === id) : trades; };

function readRules() {
  const n = (id) => Number($(id).value);
  const r = { size: n('size'), target: n('target'), maxDD: n('maxDD'), dailyLimit: n('daily') || 0, maxDays: n('days') || NO_LIMIT_DAYS, type: $('ddType').value };
  if (!(r.size >= 1000)) return ['size', 'Enter an account size of at least 1,000.'];
  if (!(r.target > 0)) return ['target', 'Enter a profit target above 0.'];
  if (!(r.maxDD > 0 && r.maxDD < r.size)) return ['maxDD', 'Enter a max drawdown above 0 and below the account size.'];
  if (!(r.dailyLimit >= 0)) return ['daily', 'The daily loss limit can’t be negative.'];
  if (!(Number.isInteger(r.maxDays) && r.maxDays >= 1 && r.maxDays <= NO_LIMIT_DAYS)) return ['days', 'Trading days must be a whole number from 1 to 250, or 0 for no limit.'];
  return r;
}

// The chosen trades, or a "not enough" card when there are too few to simulate
function usable() {
  const set = pool(), p = TNSim.prepare(set);
  $('sourceHelp').textContent = `${set.length} trade${set.length === 1 ? '' : 's'} over ${p.days.length} day${p.days.length === 1 ? '' : 's'}.` +
    (accounts.length && !$('source').options[1] ? ' Link trades to a prop account on the trade page to simulate one account.' : '');
  if (set.length >= MIN_TRADES && p.days.length >= MIN_DAYS && p.avgLoss) {
    if (!(Number($('risk').value) > 0)) $('risk').value = Math.round(p.avgLoss);   // start from how you trade now
    $('riskHelp').textContent = `Your average loss is ${whole(p.avgLoss)}, ${share(p.avgLoss, Number($('size').value) || 50000)} of this account.`;
    return { set, p };
  }
  $('riskHelp').textContent = '';
  $('results').classList.remove('stale'); $('staleNote').hidden = true;
  $('results').innerHTML = `<div class="card empty"><strong>Not enough trades yet.</strong>The simulator needs at least ${MIN_TRADES} trades over ${MIN_DAYS} different days, including some losses${$('source').value ? ', linked to this account' : ''}. So far: ${set.length} over ${p.days.length} days.<div style="margin-top:1rem"><a class="btn" href="/new-trade">Log a trade<span class="arr" aria-hidden="true">→</span></a></div></div>`;
  return null;
}

const ready = () => { $('results').innerHTML = `<div class="card empty"><strong>Ready when you are.</strong>Set the challenge above, then press Run. Your ${pool().length} trades will be replayed ${RUNS.toLocaleString('en-US')} times.</div>`; };

function run() {
  const rules = readRules();
  $('formMsg').hidden = !Array.isArray(rules);
  if (Array.isArray(rules)) { $('formMsg').textContent = rules[1]; return; }

  const ok = usable();
  if (!ok) return;
  const { set, p } = ok;

  let risk = Number($('risk').value);
  if (!(risk > 0)) { risk = Math.round(p.avgLoss); $('risk').value = risk; }
  $('riskHelp').textContent = `Your average loss is ${whole(p.avgLoss)}, ${share(p.avgLoss, rules.size)} of this account.`;

  const picks = TNSim.draws(p.days.length, RUNS, rules.maxDays);
  const levels = [...new Set([0.25, 0.5, 0.75, 1, 1.5, 2].map((x) => Math.round((rules.size * x) / 100)).concat(Math.round(p.avgLoss), risk))].sort((a, b) => a - b);
  const sweep = levels.map((r) => ({ risk: r, ...TNSim.simulate(p.days, rules, r, picks, RUNS, r === risk ? SHOW : 0) }));
  const main = sweep.find((s) => s.risk === risk);
  // 2,000 runs wobble by a point or two, so don't chase a bigger risk for a pass rate within that: take the smallest close to the top
  const top = Math.max(...sweep.map((s) => s.pass));
  const best = sweep.find((s) => s.pass >= top - 0.02);
  render(rules, p, set, risk, main, sweep, best);
  $('results').classList.remove('stale');
  $('staleNote').hidden = true;
}

// The first SHOW runs (a random sample: every run's days are random) as balance lines, trade by trade
function runsChart(rules, paths) {
  const W = 1000, H = 260;
  const n = Math.max(...paths.map((r) => r.pts.length)) - 1 || 1;
  const floor = rules.size - rules.maxDD, goal = rules.size + rules.target;
  let lo = floor, hi = goal;
  paths.forEach((r) => r.pts.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; }));
  const pad = (hi - lo) * 0.06;
  const y = (v) => (H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H).toFixed(1);
  const x = (i) => ((i / n) * W).toFixed(1);
  const top = (v) => `${(y(v) / H) * 100}%`;
  const said = { pass: 'Passed', blown: 'Blown', out: 'Ran out of days' };
  const lines = ['out', 'blown', 'pass'].flatMap((k) => paths.filter((r) => r.end === k)).map((r, i) =>
    `<polyline class="run r-${r.end}" pathLength="1" style="animation-delay:${i * 15}ms" points="${r.pts.map((v, j) => `${x(j)},${y(v)}`).join(' ')}"><title>${said[r.end]} after ${r.days} day${r.days === 1 ? '' : 's'}</title></polyline>`).join('');
  const count = (k) => paths.filter((r) => r.end === k).length;
  return `
    <section class="card" style="margin-bottom:1.5rem" aria-labelledby="h-paths">
      <div class="card-head"><h2 class="card-title" id="h-paths">${paths.length} of the runs</h2><span class="card-note">each line is one challenge, trade by trade · hover a line</span></div>
      <div class="runs-chart">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${count('pass')} of ${paths.length} sample runs passed, ${count('blown')} blew the account, ${count('out')} ran out of days">
          <line class="ref" x1="0" x2="${W}" y1="${y(rules.size)}" y2="${y(rules.size)}"/>
          <line class="ref target" x1="0" x2="${W}" y1="${y(goal)}" y2="${y(goal)}"/>
          <line class="ref floor" x1="0" x2="${W}" y1="${y(floor)}" y2="${y(floor)}"/>
          ${lines}
        </svg>
        <span class="ref-label" style="top:${top(goal)}">target ${whole(goal)}</span>
        <span class="ref-label" style="top:${top(rules.size)}">start ${whole(rules.size)}</span>
        <span class="ref-label" style="top:${top(floor)}">${rules.type === 'eod' ? 'starting floor' : 'floor'} ${whole(floor)}</span>
      </div>
      <div class="runs-key"><span class="k-pass">${count('pass')} passed</span><span class="k-blown">${count('blown')} blown</span><span class="k-out">${count('out')} ran out of days</span>${rules.type === 'eod' ? '<em class="muted" style="margin-left:auto;font-style:normal">the floor trails each run’s best day</em>' : ''}</div>
    </section>`;
}

function render(rules, p, set, risk, main, sweep, best) {
  const src = $('source').value ? ` in ${esc($('source').selectedOptions[0].textContent.replace(/ \(\d+ trades?\)$/, ''))}` : '';
  const daysTxt = rules.maxDays === NO_LIMIT_DAYS && !Number($('days').value) ? `${NO_LIMIT_DAYS} days (the cap for “no limit”)` : `${rules.maxDays} days`;
  const bar = (s) => `<i class="o-pass" style="width:${s.pass * 100}%"></i><i class="o-blown" style="width:${s.blown * 100}%"></i><i class="o-out" style="width:${s.out * 100}%"></i>`;
  const advice = best.risk !== risk && best.pass > main.pass + 0.02
    ? `<div class="callout success" style="margin-bottom:1.5rem">At ${whole(best.risk)} a trade, ${pct(best.pass)} of runs pass, against ${pct(main.pass)} at ${whole(risk)}.</div>` : '';
  $('results').innerHTML = `
    <div class="stats">
      <div class="stat"><div class="stat-label">Passed</div><div class="stat-value win">${pct(main.pass)}</div><div class="stat-sub">${Math.round(main.pass * RUNS).toLocaleString('en-US')} of ${RUNS.toLocaleString('en-US')} runs</div></div>
      <div class="stat"><div class="stat-label">Blown</div><div class="stat-value loss">${pct(main.blown)}</div><div class="stat-sub">hit the drawdown${rules.dailyLimit ? ' or daily limit' : ''}</div></div>
      <div class="stat"><div class="stat-label">Ran out of days</div><div class="stat-value">${pct(main.out)}</div><div class="stat-sub">no result after ${daysTxt}</div></div>
      <div class="stat"><div class="stat-label">Days to pass</div><div class="stat-value">${main.medianDays ?? '—'}</div><div class="stat-sub">median, for runs that passed</div></div>
      <div class="stat"><div class="stat-label">Risk per trade</div><div class="stat-value">${whole(risk)}</div><div class="stat-sub">${share(risk, rules.size)} of the account</div></div>
    </div>
    ${advice}
    ${runsChart(rules, main.paths)}
    <section class="card" aria-labelledby="h-runs">
      <div class="card-head"><h2 class="card-title" id="h-runs">How the runs ended</h2><span class="card-note">${whole(rules.size)} · target +${whole(rules.target)} · drawdown ${whole(rules.maxDD)}</span></div>
      <div class="outcome" role="img" aria-label="${pct(main.pass)} passed, ${pct(main.blown)} blown, ${pct(main.out)} ran out of days">${bar(main)}</div>
      <p class="basis">Based on ${set.length} trades over ${p.days.length} days${src}. You win ${pct(p.winRate)} of trades; an average win is ${(p.avgWin / p.avgLoss).toFixed(2)}× an average loss.</p>
    </section>
    <section class="card" style="margin-top:1.5rem" aria-labelledby="h-sweep">
      <div class="card-head"><h2 class="card-title" id="h-sweep">Pick your risk size</h2><span class="card-note">click a row to use it</span></div>
      <div class="table-wrap"><table class="db sweep">
        <thead><tr><th>Risk per trade</th><th class="num">Of account</th><th class="num">Passed</th><th class="num">Blown</th><th class="num">Ran out</th><th><span class="sr-only">Outcome bar</span></th><th class="num">Days to pass</th></tr></thead>
        <tbody>${sweep.map((s) => `
          <tr data-risk="${s.risk}" class="${s.risk === risk ? 'current' : ''}" tabindex="0">
            <td class="num" style="text-align:left">${whole(s.risk)}${s.risk === best.risk ? '<span class="tag t-green best" title="The smallest risk within 2 points of the highest pass rate">Best pick</span>' : ''}${s.risk === Math.round(p.avgLoss) ? ' <span class="muted">yours</span>' : ''}</td>
            <td class="num muted">${share(s.risk, rules.size)}</td>
            <td class="num win">${pct(s.pass)}</td><td class="num loss">${pct(s.blown)}</td><td class="num muted">${pct(s.out)}</td>
            <td><span class="mini" aria-hidden="true">${bar(s)}</span></td>
            <td class="num">${s.medianDays ?? '—'}</td>
          </tr>`).join('')}</tbody>
      </table></div>
    </section>`;
}

// A change only marks the results out of date; the Run button runs
$('simForm').addEventListener('input', (e) => {
  if (e.target.id === 'ddType') preset();
  if (e.target.id === 'source') {
    $('risk').value = '';   // the new set has its own average loss
    const acc = accounts.find((a) => a._id === e.target.value);
    if (acc && acc.size) $('size').value = acc.size;
    if (acc && acc.kind) { $('ddType').value = acc.kind === 'cfd' ? 'fixed' : 'eod'; }
    if (acc) preset();
    if (!usable()) return;
    if (!$('results').querySelector('.stats')) return ready();
  }
  if ($('results').querySelector('.stats')) { $('results').classList.add('stale'); $('staleNote').hidden = false; }
});
$('simForm').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); run(); } });
$('runBtn').addEventListener('click', run);
$('results').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-risk]');
  if (row) { $('risk').value = row.dataset.risk; run(); }
});
$('results').addEventListener('keydown', (e) => {
  const row = e.target.closest('tr[data-risk]');
  if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('risk').value = row.dataset.risk; run(); }
});

(async function load() {
  preset();
  try {
    const [t, a] = await Promise.all([TN.api('/api/trades'), TN.api('/api/prop').catch(() => ({ accounts: [] }))]);
    trades = (t.trades || []).filter((x) => Number.isFinite(x.profitLoss)).sort((x, y) => new Date(x.date) - new Date(y.date));
    accounts = a.accounts || [];
    const counts = trades.reduce((m, x) => (x.propAccount ? m.set(x.propAccount, (m.get(x.propAccount) || 0) + 1) : m), new Map());
    $('source').insertAdjacentHTML('beforeend', accounts.filter((x) => counts.has(x._id)).map((x) =>
      `<option value="${esc(x._id)}">${esc([x.firm, x.label].filter(Boolean).join(' · '))} (${counts.get(x._id)} trade${counts.get(x._id) === 1 ? '' : 's'})</option>`).join(''));
    if (usable()) ready();
  } catch (e) {
    $('results').innerHTML = `<div class="card empty"><strong>Couldn't load your trades.</strong>${esc(e.message)}</div>`;
  }
})();
