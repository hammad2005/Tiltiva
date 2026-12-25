/*
 * analytics.js — the Analytics page (/analytics).
 * Fetches all trades once, filters by period in the browser, and computes every figure
 * here (same formulas as GET /api/trades/stats/overview) so tooltips can show the maths.
 * Charts use the vendored Chart.js; tables get hover "peeks" via TN.peek (ui.js).
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;
const pl = (t) => Number(t.profitLoss) || 0;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const fmtN = (n) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fullDate = (d) => TN.date(d, { month: 'short', day: 'numeric', year: 'numeric' });

let allTrades = [];
let currentFilter = '';
const charts = {};
let dayRows = [], symRows = [], setupRows = [], marketRows = [], ruleRows = [], emoRows = [], confRows = [];

/* ── Period filter ─────────────────────────────────────────────────────── */

const PERIODS = { '': 'all time', week: 'the last 7 days', month: 'the last 30 days', quarter: 'the last 90 days' };
const DAYS = { week: 7, month: 30, quarter: 90 };

function filterByDate(range, btn) {
    currentFilter = range;
    document.querySelectorAll('#periods button').forEach((b) => b.classList.toggle('active', b === btn));
    render();
}

function inPeriod() {
    if (!DAYS[currentFilter]) return allTrades;
    const from = TN.localDay(DAYS[currentFilter] - 1);   // "last 7 days" = today and the 6 before
    return allTrades.filter((t) => TN.dayKey(t.date) >= from);
}

/* ── Load + render ─────────────────────────────────────────────────────── */

async function load() {
    try {
        allTrades = (await TN.api('/api/trades')).trades || [];
    } catch (e) {
        $('summary').textContent = `Couldn't load your trades: ${e.message}`;
        return;
    }
    render();
}

function render() {
    const trades = inPeriod();
    if (!trades.length) {
        $('content').hidden = true;
        $('emptyPeriod').hidden = false;
        $('emptyText').innerHTML = allTrades.length
            ? `<strong>No trades in ${PERIODS[currentFilter]}.</strong>Pick a longer period above.`
            : '<strong>Nothing to analyse yet.</strong>Log a few trades and this page fills in.<div style="margin-top:1rem;"><a href="/new-trade" class="btn">New trade<span class="arr" aria-hidden="true">→</span></a></div>';
        $('summary').textContent = allTrades.length ? '' : 'Your numbers appear after your first trade.';
        return;
    }
    $('emptyPeriod').hidden = true;
    $('content').hidden = false;

    // Oldest first, for running totals; same-day ties keep the API's order reversed (API is newest first)
    const sorted = trades.map((t, i) => ({ t, i })).sort((a, b) => new Date(a.t.date) - new Date(b.t.date) || b.i - a.i).map((x) => x.t);
    $('summary').textContent = `${trades.length} trade${trades.length === 1 ? '' : 's'} in ${PERIODS[currentFilter]} · ${fullDate(sorted[0].date)} – ${fullDate(sorted[sorted.length - 1].date)}`;

    buildStats(trades);
    buildEquityAndDrawdown(sorted);
    buildRollingChart(sorted);
    buildStreaks(sorted);
    buildDayAnalysis(sorted);
    buildSymbolTable(trades);
    buildSetupTable(trades);
    buildMarketTable(trades);
    buildRulesTable(trades);
    buildEmotionTable(trades);
    buildConfidenceTable(trades);
}

/* ── Summary stats (formulas match the API's stats/overview) ───────────── */

function stat(label, value, cls, sub, tip) {
    return `<div class="stat">
        <div class="stat-label"><span class="has-tip" tabindex="0">${label}<span class="tip" role="tooltip">${tip}</span></span></div>
        <div class="stat-value ${cls}">${value}</div>
        <div class="stat-sub">${sub}</div></div>`;
}

function buildStats(trades) {
    const n = trades.length;
    const wins = trades.filter((t) => t.result === 'win'), losses = trades.filter((t) => t.result === 'loss');
    const grossWin = sum(wins.map(pl)), grossLoss = Math.abs(sum(losses.map(pl)));
    const net = sum(trades.map(pl));
    const wr = wins.length / n, lr = losses.length / n;   // loss rate isn't 1 − win rate: breakevens lose nothing
    const avgWin = wins.length ? grossWin / wins.length : 0;
    const avgLoss = losses.length ? grossLoss / losses.length : 0;
    const pf = grossLoss > 0 ? grossWin / grossLoss : null;
    const exp = wr * avgWin - lr * avgLoss;
    const evals = trades.filter((t) => t.isEval);   // Analytics measures your trading, so eval trades count here
    const even = n - wins.length - losses.length;

    $('stats').innerHTML =
        stat('Net P&amp;L', money(net), plClass(net), evals.length ? `includes ${money(sum(evals.map(pl)))} on evals` : `${wins.length} won · ${losses.length} lost${even ? ` · ${even} even` : ''}`,
            `Sum of every trade's P&amp;L in this period${evals.length ? ', eval trades included: this page measures your trading. The Dashboard shows real money only' : ''}.<code>${money(net)} over ${n} trades</code>`) +
        stat('Win rate', `${(wr * 100).toFixed(1)}%`, '', `${wins.length} of ${n}`,
            `Trades marked win, out of all trades.<code>${wins.length} ÷ ${n} = ${(wr * 100).toFixed(1)}%</code>`) +
        stat('Profit factor', pf === null ? '—' : pf.toFixed(2), '', pf === null ? 'no losses yet' : pf >= 1 ? 'profitable' : 'losing more than making',
            `Gross from winning trades ÷ gross from losing trades.<code>${pf === null ? 'needs at least one loss' : `<span class="tw">${fmtN(grossWin)}</span> ÷ <span class="tl">${fmtN(grossLoss)}</span> = ${pf.toFixed(2)}`}</code>`) +
        stat('Avg win', money(avgWin), avgWin ? 'win' : '', 'per winning trade',
            `Gross from wins ÷ number of wins.<code>${fmtN(grossWin)} ÷ ${wins.length || 0} = ${fmtN(avgWin)}</code>`) +
        stat('Avg loss', money(-avgLoss), avgLoss ? 'loss' : '', 'per losing trade',
            `Gross from losses ÷ number of losses.<code>${fmtN(grossLoss)} ÷ ${losses.length || 0} = ${fmtN(avgLoss)}</code>`) +
        stat('Expectancy', money(exp), plClass(exp), 'expected per trade',
            `What a trade is worth on average: how often you win × the average win, minus how often you lose × the average loss.<code>${wr.toFixed(2)} × ${fmtN(avgWin)} − ${lr.toFixed(2)} × ${fmtN(avgLoss)} = ${money(exp)}</code>`);
}

/* ── Charts ────────────────────────────────────────────────────────────── */

Chart.defaults.font.family = "'DM Mono', ui-monospace, monospace";
Chart.defaults.font.size = 11;
// Chart colours come from the theme tokens so they follow dark mode
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
Chart.defaults.color = css('--faint');
document.addEventListener('themechange', () => { Chart.defaults.color = css('--faint'); if (allTrades.length) render(); });

const shortMoney = (v) => (v < 0 ? '−' : '') + TN.sym + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 });

function lineChart(id, datasets, tooltip) {
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart($(id), {
        type: 'line',
        data: { labels: datasets[0].data.map((_, i) => i), datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 250 },
            interaction: { mode: 'index', intersect: false },
            elements: { point: { radius: 0, hoverRadius: 4, hoverBorderWidth: 2, hoverBackgroundColor: css('--surface') }, line: { borderWidth: 1.6, tension: 0.25 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: css('--pop'), padding: 9, cornerRadius: 6, displayColors: false,
                    titleFont: { family: "'DM Sans', sans-serif", weight: '600', size: 12 }, bodyFont: { size: 11 },
                    callbacks: tooltip,
                },
            },
            scales: {
                x: { display: false },
                y: { border: { display: false }, grid: { color: (c) => (c.tick.value === 0 ? css('--tick') : css('--hover')) }, ticks: { callback: shortMoney, maxTicksLimit: 5 } },
            },
        },
    });
}

function buildEquityAndDrawdown(sorted) {
    let run = 0, peak = 0;
    const cum = [], peaks = [], dd = [];
    sorted.forEach((t) => { run += pl(t); peak = Math.max(peak, run); cum.push(+run.toFixed(2)); peaks.push(peak); dd.push(+(run - peak).toFixed(2)); });
    const up = run >= 0;
    const title = (items) => { const t = sorted[items[0].dataIndex]; return `${fullDate(t.date)} · ${t.symbol}`; };

    $('eqNote').textContent = `${sorted.length} trades · ${money(run)}`;
    lineChart('equityChart', [{ data: cum, borderColor: css('--ink'), fill: 'origin', backgroundColor: up ? 'rgba(106,167,127,0.14)' : 'rgba(224,139,124,0.16)' }], {
        title,
        label: (c) => [`Trade  ${money(pl(sorted[c.dataIndex]))}`, `Total  ${money(cum[c.dataIndex])}`],
    });

    const maxDD = Math.min(...dd);
    const at = dd.indexOf(maxDD);
    $('ddNote').textContent = maxDD < 0 ? `max ${money(maxDD)} · ${TN.date(sorted[at].date)}` : 'no drawdown';
    lineChart('drawdownChart', [{ data: dd, borderColor: css('--loss'), fill: 'origin', backgroundColor: 'rgba(196,64,47,0.08)' }], {
        title,
        label: (c) => [`Below peak  ${money(dd[c.dataIndex])}`, `Peak  ${money(peaks[c.dataIndex])}`, `Total  ${money(cum[c.dataIndex])}`],
    });
}

function buildRollingChart(sorted) {
    const WIN = 20;
    const pls = sorted.map(pl);
    const box = $('rollingChart').parentElement;
    if (pls.length < WIN) {
        box.hidden = true;
        $('rollNote').textContent = `needs ${WIN} trades · ${pls.length} so far`;
        return;
    }
    box.hidden = false;
    const rolling = pls.map((_, i) => (i < WIN - 1 ? null : +(sum(pls.slice(i - WIN + 1, i + 1)) / WIN).toFixed(2)));
    const last = rolling[rolling.length - 1], first = rolling[WIN - 1];
    $('rollNote').textContent = `now ${money(last)} · ${last >= first ? 'up' : 'down'} from ${money(first)}`;
    lineChart('rollingChart', [{ data: rolling, borderColor: css('--ink'), spanGaps: false, fill: false }], {
        title: (items) => `Trades ${items[0].dataIndex - WIN + 2}–${items[0].dataIndex + 1}`,
        label: (c) => (c.raw == null ? `Needs ${WIN} trades` : [`Average  ${money(c.raw)}`, `Ends  ${fullDate(sorted[c.dataIndex].date)} · ${sorted[c.dataIndex].symbol}`]),
    });
}

/* ── Streaks ───────────────────────────────────────────────────────────── */

function buildStreaks(sorted) {
    // Runs of consecutive wins ('W') and non-wins ('L'), with where each run starts and ends
    const runs = [];
    sorted.forEach((t, i) => {
        const k = t.result === 'win' ? 'W' : 'L';
        const r = runs[runs.length - 1];
        if (r && r.k === k) { r.end = i; r.len++; } else runs.push({ k, start: i, end: i, len: 1 });
    });
    const of = (k) => runs.filter((r) => r.k === k);
    const longest = (k) => of(k).reduce((a, b) => (b.len > (a ? a.len : 0) ? b : a), null);
    const avg = (k) => (of(k).length ? (sum(of(k).map((r) => r.len)) / of(k).length).toFixed(1) : '—');
    const span = (r) => {
        if (!r) return 'None in this period.';
        const ts = sorted.slice(r.start, r.end + 1);
        const net = sum(ts.map(pl));
        return `${fullDate(ts[0].date)} → ${fullDate(ts[ts.length - 1].date)}<code>${ts.map((t) => esc(t.symbol)).join(' · ')}<br><span class="${net >= 0 ? 'tw' : 'tl'}">${money(net)}</span> over the run</code>`;
    };
    const bw = longest('W'), bl = longest('L'), cur = runs[runs.length - 1];

    $('streaks').innerHTML =
        stat('Longest winning run', bw ? bw.len : 0, 'win', 'trades in a row', span(bw)) +
        stat('Longest losing run', bl ? bl.len : 0, 'loss', 'losses or evens in a row', span(bl)) +
        stat('Avg winning run', avg('W'), '', `${of('W').length} runs`, 'Mean length of every winning run in this period.') +
        stat('Avg losing run', avg('L'), '', `${of('L').length} runs`, 'Mean length of every losing (or even) run in this period.') +
        stat('Current run', `${cur.len}${cur.k}`, cur.k === 'W' ? 'win' : 'loss', cur.k === 'W' ? 'wins going in' : 'without a win', `Your most recent ${cur.len === 1 ? 'trade' : `${cur.len} trades`}: ${span(cur)}`);
}

/* ── Best days (Wilson-adjusted reliability score) ─────────────────────── */

// Scales values to 0..1 so differently-sized metrics can be weighted together
function minmax(arr) {
    const clean = arr.filter((v) => isFinite(v));
    if (!clean.length) return arr.map(() => 0);
    const mn = Math.min(...clean), mx = Math.max(...clean);
    if (mx === mn) return arr.map(() => 0.5);
    return arr.map((v) => (isFinite(v) ? (v - mn) / (mx - mn) : 0));
}

// Lower bound of the 95% Wilson interval: a win rate that small samples can't flatter
function wilsonLow(wins, n) {
    if (n === 0) return 0;
    const z = 1.96, p = wins / n;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
    return Math.max(0, center - margin) * 100;
}

const rateBar = (v) => `<span class="bar"><span class="progress ${v >= 50 ? 'win' : v >= 45 ? 'mid' : 'low'}"><i style="width:${Math.max(2, Math.min(100, v)).toFixed(0)}%"></i></span><span>${v.toFixed(0)}%</span></span>`;

function buildDayAnalysis(sorted) {
    const ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // Dates are stored as UTC midnight; +12h keeps the weekday right in any time zone
    const dayOf = (d) => NAMES[new Date(new Date(d).getTime() + 12 * 3600 * 1000).getUTCDay()];
    const groups = {};
    sorted.forEach((t) => { const d = dayOf(t.date); (groups[d] = groups[d] || []).push(t); });

    const rows = ORDER.filter((d) => groups[d]).map((day) => {
        const ts = groups[day], pls = ts.map(pl), n = pls.length;
        const wins = ts.filter((t) => t.result === 'win').length;
        const avgPL = sum(pls) / n;
        const s = [...pls].sort((a, b) => a - b);
        const medPL = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;   // median shrugs off one huge trade
        const std = Math.sqrt(sum(pls.map((v) => (v - avgPL) ** 2)) / Math.max(n - 1, 1));
        return { day, n, wins, winRate: (wins / n) * 100, ci: wilsonLow(wins, n), avgPL, medPL, std, sharpe: std > 0 ? avgPL / std : 0, net: sum(pls) };
    });

    const nCI = minmax(rows.map((r) => r.ci));
    const nAR = minmax(rows.map((r) => (r.std > 0 ? r.medPL / r.std : 0)));
    const nSH = minmax(rows.map((r) => r.sharpe));
    dayRows = rows.map((r, i) => ({ ...r, nCI: nCI[i], nAR: nAR[i], nSH: nSH[i], score: 0.6 * nCI[i] + 0.25 * nAR[i] + 0.15 * nSH[i] }))
        .sort((a, b) => b.score - a.score);

    const signal = (s) => (s >= 0.6 ? TN.tag('Trade', 't-green') : s >= 0.35 ? TN.tag('Watch', 't-yellow') : TN.tag('Avoid', 't-red'));
    $('dayTableContainer').innerHTML = `<table class="db">
        <thead><tr><th></th><th>Day</th><th class="num">Trades</th><th>Win rate</th><th>Consistency</th><th class="num">Avg P&amp;L</th><th>Score</th><th>Signal</th></tr></thead>
        <tbody>${dayRows.map((r, i) => `<tr data-peek="day" data-i="${i}">
            <td class="rank">${i + 1}</td>
            <td class="sym">${r.day}</td>
            <td class="num">${r.n}</td>
            <td>${rateBar(r.winRate)}</td>
            <td>${rateBar(r.ci)}</td>
            <td class="num ${plClass(r.avgPL)}">${money(r.avgPL)}</td>
            <td><span class="bar"><span class="progress"><i style="width:${Math.max(2, r.score * 100).toFixed(0)}%"></i></span><span>${(r.score * 10).toFixed(1)}</span></span></td>
            <td>${signal(r.score)}</td>
        </tr>`).join('')}</tbody></table>`;
}

/* ── Symbols ───────────────────────────────────────────────────────────── */

function buildSymbolTable(trades) {
    const by = {};
    trades.forEach((t) => (by[t.symbol] = by[t.symbol] || []).push(t));
    symRows = Object.entries(by).map(([symbol, ts]) => {
        const pls = ts.map(pl), wins = ts.filter((t) => t.result === 'win').length, losses = ts.filter((t) => t.result === 'loss').length;
        return { symbol, ts, n: ts.length, wins, losses, wr: (wins / ts.length) * 100, net: sum(pls), best: Math.max(...pls), worst: Math.min(...pls) };
    }).sort((a, b) => b.net - a.net);

    $('symbolTableContainer').innerHTML = `<table class="db">
        <thead><tr><th>Symbol</th><th class="num">Trades</th><th>Won / lost</th><th class="num">Win rate</th><th class="num">Net</th><th class="num">Best</th><th class="num">Worst</th></tr></thead>
        <tbody>${symRows.map((r, i) => `<tr data-peek="symbol" data-i="${i}">
            <td class="sym">${esc(r.symbol)}</td>
            <td class="num">${r.n}</td>
            <td><span class="wl" aria-label="${r.wins} won, ${r.losses} lost"><b style="width:${(r.wins / r.n) * 100}%"></b><i style="width:${(r.losses / r.n) * 100}%"></i></span></td>
            <td class="num">${r.wr.toFixed(0)}%</td>
            <td class="num ${plClass(r.net)}">${money(r.net)}</td>
            <td class="num ${plClass(r.best)}">${money(r.best)}</td>
            <td class="num ${plClass(r.worst)}">${money(r.worst)}</td>
        </tr>`).join('')}</tbody></table>`;
}

/* ── Setups + market conditions ────────────────────────────────────────── */

// R made on one trade, from its entry / exit / stop (null when any is missing)
const rOf = (t) => TN.plan({ entry: t.entryPrice, exit: t.exitPrice, stop: t.stopLoss }).r;
const fmtR = (r) => (r == null ? '—' : `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}R`);

// One table grouped by a trade field: rows sorted by net, with win rate, avg, avg R and share of net
function groupRows(trades, key) {
    const by = {};
    trades.forEach((t) => (by[t[key] || ''] = by[t[key] || ''] || []).push(t));
    return Object.entries(by).map(([k, ts]) => {
        const rs = ts.map(rOf).filter((r) => r != null);
        return { key: k, ...groupStats(ts), avgR: rs.length ? sum(rs) / rs.length : null, nR: rs.length };
    }).sort((a, b) => b.net - a.net);
}
function groupTable(rows, trades, { peek, label, cell }) {
    const total = sum(trades.map(pl));
    return `<table class="db">
        <thead><tr><th>${label}</th><th class="num">Trades</th><th>Win rate</th><th class="num">Avg P&amp;L</th>
        <th class="num"><span class="has-tip" tabindex="0">Avg R<span class="tip below end" role="tooltip">Average result in R: (exit − entry) ÷ (entry − stop). Only trades with an entry, exit and stop count.</span></span></th>
        <th class="num">Net</th><th class="num">Share of net</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr data-peek="${peek}" data-i="${i}">
            <td>${cell(r.key)}</td>
            <td class="num">${r.n}</td><td>${rateBar(r.wr)}</td>
            <td class="num ${plClass(r.avg)}">${money(r.avg)}</td>
            <td class="num ${r.avgR == null ? 'muted' : plClass(r.avgR)}"${r.nR && r.nR < r.n ? ` title="from ${r.nR} of ${r.n} trades"` : ''}>${fmtR(r.avgR)}</td>
            <td class="num ${plClass(r.net)}">${money(r.net)}</td>
            <td class="num muted">${total > 0 ? `${Math.round((r.net / total) * 100)}%` : '—'}</td></tr>`).join('')}</tbody></table>`;   // a share of a loss reads backwards
}

function buildSetupTable(trades) {
    setupRows = groupRows(trades, 'model').map((r) => ({ ...r, setup: r.key, symbol: r.key || 'No setup' }));
    $('setupTableContainer').innerHTML = groupTable(setupRows, trades, {
        peek: 'setup', label: 'Setup', cell: (k) => (k ? TN.tag(k) : '<span class="muted">No setup</span>'),
    });
}

function buildMarketTable(trades) {
    const tagged = trades.filter((t) => t.marketCondition);
    if (!tagged.length) {
        marketRows = [];
        $('marketTableContainer').innerHTML = '<div class="empty"><strong>No market conditions yet.</strong>Pick one in the Plan section when you log or edit a trade.</div>';
        return;
    }
    marketRows = groupRows(trades, 'marketCondition');
    $('marketTableContainer').innerHTML = groupTable(marketRows, trades, {
        peek: 'market', label: 'Market', cell: (k) => (k ? TN.tag(k, 't-gray') : '<span class="muted">Not set</span>'),
    });
}

/* ── Rules: what breaking each one costs ───────────────────────────────── */

// Each rule against trades that broke no rule at all, so "vs clean" is the price of breaking it
function buildRulesTable(trades) {
    const box = $('rulesTableContainer');
    const broke = trades.filter((t) => (t.brokenRules || []).length);
    if (!broke.length) {
        ruleRows = [];
        $('rulesSplit').innerHTML = '';
        box.innerHTML = '<div class="empty"><strong>No broken rules in this period.</strong>Write your rules in <a href="/settings#playbook">Settings → Playbook</a>, then tick the ones you break when you log a trade.</div>';
        return;
    }
    const clean = trades.filter((t) => !(t.brokenRules || []).length);
    const cleanAvg = clean.length ? sum(clean.map(pl)) / clean.length : null;
    const side = (label, ts) => { const g = groupStats(ts); return `<div><b class="${plClass(g.avg)}">${money(g.avg)}</b><span>avg · ${label} · ${g.n} trade${g.n === 1 ? '' : 's'}, ${g.wr.toFixed(0)}% won</span></div>`; };
    $('rulesSplit').innerHTML = `${clean.length ? side('followed every rule', clean) : ''}${side('broke a rule', broke)}`
        + (clean.length ? '<p class="rules-note">Cost = (avg when broken − avg when every rule was followed) × times broken: roughly what breaking it took from you.</p>' : '');

    const by = {};
    broke.forEach((t) => t.brokenRules.forEach((r) => (by[r] = by[r] || []).push(t)));
    ruleRows = Object.entries(by).map(([rule, ts]) => {
        const g = groupStats(ts);
        return { rule, ...g, cost: cleanAvg == null ? null : (g.avg - cleanAvg) * g.n };
    }).sort((a, b) => (a.cost ?? a.net) - (b.cost ?? b.net));
    box.innerHTML = `<table class="db">
        <thead><tr><th>Rule</th><th class="num">Broken</th><th>Win rate</th><th class="num">Avg when broken</th>
        <th class="num">Cost</th>
        <th class="num">Net when broken</th></tr></thead>
        <tbody>${ruleRows.map((r, i) => `<tr data-peek="rule" data-i="${i}">
            <td>${esc(r.rule)}</td><td class="num">${r.n}</td><td>${rateBar(r.wr)}</td>
            <td class="num ${plClass(r.avg)}">${money(r.avg)}</td>
            <td class="num ${r.cost == null ? 'muted' : plClass(r.cost)}">${r.cost == null ? '—' : money(r.cost)}</td>
            <td class="num ${plClass(r.net)}">${money(r.net)}</td></tr>`).join('')}</tbody></table>`;
}

/* ── Mind: emotion + confidence ────────────────────────────────────────── */

function groupStats(ts) {
    const pls = ts.map(pl), wins = ts.filter((t) => t.result === 'win').length;
    return { ts, n: ts.length, wins, wr: (wins / ts.length) * 100, avg: sum(pls) / ts.length, net: sum(pls) };
}

function buildEmotionTable(trades) {
    const box = $('emotionTableContainer');
    const withE = trades.filter((t) => t.emotionBefore);
    if (!withE.length) { box.innerHTML = '<div class="empty">No emotions logged in this period. Pick one when you log a trade.</div>'; emoRows = []; return; }
    const by = {};
    withE.forEach((t) => (by[t.emotionBefore] = by[t.emotionBefore] || []).push(t));
    emoRows = Object.entries(by).map(([emotion, ts]) => ({ emotion, ...groupStats(ts) })).sort((a, b) => b.wr - a.wr || b.avg - a.avg);
    box.innerHTML = `<table class="db">
        <thead><tr><th>Feeling</th><th class="num">Trades</th><th>Win rate</th><th class="num">Avg P&amp;L</th></tr></thead>
        <tbody>${emoRows.map((r, i) => `<tr data-peek="emotion" data-i="${i}">
            <td>${TN.emotionTag(r.emotion)}</td><td class="num">${r.n}</td><td>${rateBar(r.wr)}</td>
            <td class="num ${plClass(r.avg)}">${money(r.avg)}</td></tr>`).join('')}</tbody></table>`;
}

function buildConfidenceTable(trades) {
    const box = $('confidenceTableContainer');
    const withC = trades.filter((t) => t.confidenceLevel != null);
    if (!withC.length) { box.innerHTML = '<div class="empty">No confidence scores in this period.</div>'; confRows = []; return; }
    const BUCKETS = [['Low', 1, 3], ['Medium', 4, 6], ['High', 7, 10]];
    confRows = BUCKETS.map(([label, lo, hi]) => ({ label, lo, hi, ts: withC.filter((t) => t.confidenceLevel >= lo && t.confidenceLevel <= hi) }))
        .filter((b) => b.ts.length).map((b) => ({ ...b, ...groupStats(b.ts) }));
    box.innerHTML = `<table class="db">
        <thead><tr><th>Confidence</th><th class="num">Trades</th><th>Win rate</th><th class="num">Avg</th><th class="num">Total</th></tr></thead>
        <tbody>${confRows.map((r, i) => `<tr data-peek="conf" data-i="${i}">
            <td>${r.label} <span class="muted">${r.lo}–${r.hi}</span></td><td class="num">${r.n}</td><td>${rateBar(r.wr)}</td>
            <td class="num ${plClass(r.avg)}">${money(r.avg)}</td><td class="num ${plClass(r.net)}">${money(r.net)}</td></tr>`).join('')}</tbody></table>`;
}

/* ── Peeks: hover a row to see the reasoning behind it ─────────────────── */

const m = (v) => `<span class="m ${v > 0 ? 'tw' : v < 0 ? 'tl' : ''}">${money(v)}</span>`;
const tradeLine = (t) => `<span class="k">${TN.date(t.date)}</span> ${esc(t.symbol)} ${m(pl(t))}`;

const PEEKS = {
    day(r) {
        const verdict = r.score >= 0.6 ? 'Trade' : r.score >= 0.35 ? 'Watch' : 'Avoid';
        return `<div class="h">${r.day}s</div>
            <p>${r.wins} of ${r.n} won (${r.winRate.toFixed(0)}%). Allowing for the sample size, your real win rate here is likely at least <b>${r.ci.toFixed(0)}%</b>.</p>
            <p><span class="k">Median</span> ${m(r.medPL)} · <span class="k">avg</span> ${m(r.avgPL)} · <span class="k">spread</span> <span class="m">${TN.sym}${fmtN(r.std)}</span></p>
            <p class="k">Score = 0.60 × consistency ${r.nCI.toFixed(2)} + 0.25 × edge ${r.nAR.toFixed(2)} + 0.15 × stability ${r.nSH.toFixed(2)} = <span class="m" style="color:#fff">${r.score.toFixed(2)}</span> → ${verdict}</p>
            <p class="k">Scores compare your days with each other, so the best day here scores high even in a bad month.</p>`;
    },
    symbol(r) {
        const recent = [...r.ts].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
        return `<div class="h">${esc(r.symbol)} · last ${recent.length}</div>${recent.map((t) => `<div>${tradeLine(t)} <span class="k">${esc(t.direction || '')}</span></div>`).join('')}`;
    },
    emotion(r) {
        const best = r.ts.reduce((a, b) => (pl(b) > pl(a) ? b : a)), worst = r.ts.reduce((a, b) => (pl(b) < pl(a) ? b : a));
        const after = {};
        r.ts.forEach((t) => { if (t.emotionAfter) after[t.emotionAfter] = (after[t.emotionAfter] || 0) + 1; });
        const afterTxt = Object.entries(after).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e, c]) => `${TN.cap(e)} ${c}`).join(', ');
        return `<div class="h">Feeling ${esc(TN.cap(r.emotion))} before</div>
            <p><span class="k">Net</span> ${m(r.net)} over ${r.n} trade${r.n === 1 ? '' : 's'}</p>
            <p><span class="k">Best</span> ${tradeLine(best)}<br><span class="k">Worst</span> ${tradeLine(worst)}</p>
            ${afterTxt ? `<p><span class="k">Felt after:</span> ${esc(afterTxt)}</p>` : ''}`;
    },
    rule(r) {
        const recent = [...r.ts].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
        return `<div class="h">${esc(r.rule)} · last ${recent.length} breaks</div>${recent.map((t) => `<div>${tradeLine(t)}</div>`).join('')}`;
    },
    setup(r) { return PEEKS.symbol({ ...r, symbol: r.setup || 'No setup' }); },
    // Which setups work in this market, best first: the question the table exists to answer
    market(r) {
        const setups = groupRows(r.ts, 'model').slice(0, 5);
        return `<div class="h">${esc(r.key ? TN.cap(r.key) : 'Not set')} · by setup</div>${setups.map((g) =>
            `<div>${esc(g.key || 'No setup')} <span class="k">${g.n}× · ${g.wr.toFixed(0)}% won</span> ${m(g.net)}</div>`).join('')}`;
    },
    conf(r) {
        const levels = [];
        for (let c = r.lo; c <= r.hi; c++) {
            const ts = r.ts.filter((t) => t.confidenceLevel === c);
            if (ts.length) { const g = groupStats(ts); levels.push(`<div><span class="m">${c}/10</span> <span class="k">${g.n}×</span> ${g.wr.toFixed(0)}% won · avg ${m(g.avg)}</div>`); }
        }
        return `<div class="h">${r.label} confidence, by score</div>${levels.join('')}`;
    },
};

const ROWS = { day: () => dayRows, symbol: () => symRows, setup: () => setupRows, market: () => marketRows, rule: () => ruleRows, emotion: () => emoRows, conf: () => confRows };
TN.peek($('content'), (el) => {
    const r = ROWS[el.dataset.peek] && ROWS[el.dataset.peek]()[+el.dataset.i];
    return r ? PEEKS[el.dataset.peek](r) : '';
});

load();
