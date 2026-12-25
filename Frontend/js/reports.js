/*
 * reports.js — the Reports page (/reports).
 * Fetches all trades once; each builder turns the trades in the chosen period into
 * { headers, rows }, which feeds both the live preview table and the CSV download.
 * Downloads made this session are kept in sessionStorage for re-download.
 */


const $ = (id) => document.getElementById(id);
const pl = (t) => t.profitLoss || 0;
// API order is newest first; reverse, then a stable sort keeps same-day trades oldest first (matches Analytics)
const chrono = (ts) => [...ts].reverse().sort((a, b) => new Date(a.date) - new Date(b.date));

let allTrades = null;
let range = 'all';

/* ── Period ────────────────────────────────────────────────────────────── */

function setRange(r) {
    range = r;
    $('ranges').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.arg === r));
    $('customRange').hidden = r !== 'custom';
    renderPreview();
}

function applyDateFilter(trades) {
    if (range === 'all') return trades;
    if (range === 'custom') {
        const start = $('startDate').value, end = $('endDate').value;
        if (!start || !end) return null;
        return trades.filter((t) => { const d = new Date(t.date); return d >= new Date(start) && d <= new Date(end); });
    }
    const days = { week: 7, month: 30, quarter: 90, year: 365 }[range];
    const from = TN.localDay(days - 1);   // today and the days before it, by calendar day
    return trades.filter((t) => TN.dayKey(t.date) >= from);
}

/* ── Builders: trades → { headers, rows } ──────────────────────────────── */

function buildPerformance(trades) {
    const total = trades.length;
    const wTrades = trades.filter((t) => t.result === 'win'), lTrades = trades.filter((t) => t.result === 'loss');
    // Total P&L is real money (eval trades kept apart, as everywhere). The per-trade figures measure your
    // trading, so they use every trade: mixing real sums with all-trade counts would dilute them
    const sumW = wTrades.reduce((s, t) => s + pl(t), 0);
    const sumL = Math.abs(lTrades.reduce((s, t) => s + pl(t), 0));
    const totalPL = trades.reduce((s, t) => s + TN.realPL(t), 0);
    const evalPL = trades.filter((t) => t.isEval).reduce((s, t) => s + pl(t), 0);
    const avgWin = wTrades.length ? sumW / wTrades.length : 0;
    const avgLoss = lTrades.length ? sumL / lTrades.length : 0;
    const wr = total ? wTrades.length / total : 0, lr = total ? lTrades.length / total : 0;   // breakevens lose nothing
    const pls = trades.map(pl);
    return {
        headers: ['Metric', 'Value'],
        rows: [
            ['Total Trades', total],
            ['Wins', wTrades.length], ['Losses', lTrades.length], ['Breakeven', total - wTrades.length - lTrades.length],
            ['Win Rate', (wr * 100).toFixed(1) + '%'],
            ['Total P&L', totalPL.toFixed(2)],
            ...(trades.some((t) => t.isEval) ? [['Eval P&L (not in total)', evalPL.toFixed(2)]] : []),
            ['Average Win', avgWin.toFixed(2)],
            ['Average Loss', (-avgLoss).toFixed(2)],
            ['Profit Factor', sumL > 0 ? (sumW / sumL).toFixed(2) : sumW > 0 ? '∞' : '0.00'],
            ['Expectancy', (wr * avgWin - lr * avgLoss).toFixed(2)],
            ['Best Trade', Math.max(...pls).toFixed(2)],
            ['Worst Trade', Math.min(...pls).toFixed(2)],
        ],
    };
}

function buildDetailed(trades) {
    return {
        headers: ['Date', 'Symbol', 'Direction', 'Strategy', 'Shares', 'P&L', 'Result', 'Session', 'Market', 'Entry', 'Exit', 'Stop', 'Target', 'R:R', 'R',
            'Confidence', 'Emotion Before', 'Emotion After', 'Mistakes', 'Rules Broken', 'What Went Right', 'What Went Wrong'],
        rows: trades.map((t) => [
            String(t.date).slice(0, 10), t.symbol, t.direction || '', t.model || '', t.shares || '', pl(t).toFixed(2), t.result || '',
            t.session || '', t.marketCondition || '', t.entryPrice ?? '', t.exitPrice ?? '', t.stopLoss ?? '', t.takeProfit ?? '', t.riskRewardRatio || '',
            (() => { const r = TN.plan({ entry: t.entryPrice, exit: t.exitPrice, stop: t.stopLoss }).r; return r == null ? '' : r.toFixed(2); })(),
            t.confidenceLevel || '', t.emotionBefore || '', t.emotionAfter || '', (t.mistakeTag || []).join('; '), (t.brokenRules || []).join('; '), t.whatWentRight || '', t.whatWentWrongI || '',
        ]),
    };
}

function groupRows(trades, keyOf, withAvg) {
    const map = {};
    trades.forEach((t) => {
        const k = keyOf(t);
        const s = (map[k] = map[k] || { trades: 0, real: 0, wins: 0, losses: 0, pl: 0 });
        s.trades++; s.pl += TN.realPL(t);
        if (!t.isEval) s.real++;   // the average is over the trades whose P&L is in the total
        if (t.result === 'win') s.wins++;
        if (t.result === 'loss') s.losses++;
    });
    return Object.entries(map).map(([k, s]) => [k, s.trades, s.wins, s.losses, ((s.wins / s.trades) * 100).toFixed(1) + '%', s.pl.toFixed(2), ...(withAvg ? [(s.real ? s.pl / s.real : 0).toFixed(2)] : [])]);
}

function buildMonthly(trades) {
    return { headers: ['Month', 'Trades', 'Wins', 'Losses', 'Win Rate', 'Total P&L'], rows: groupRows(trades, (t) => String(t.date).slice(0, 7), false).sort((a, b) => a[0].localeCompare(b[0])) };
}

function buildStrategy(trades) {
    return { headers: ['Strategy', 'Trades', 'Wins', 'Losses', 'Win Rate', 'Total P&L', 'Avg P&L'], rows: groupRows(trades, (t) => t.model || 'Unknown', true).sort((a, b) => b[5] - a[5]) };
}

function buildRisk(trades) {
    const ordered = chrono(trades);   // drawdown and streaks only make sense oldest → newest
    const pls = ordered.map(pl);
    let peak = 0, cum = 0, maxDD = 0;
    pls.forEach((v) => { cum += v; if (cum > peak) peak = cum; maxDD = Math.max(maxDD, peak - cum); });
    let maxLoss = 0, maxWin = 0, curL = 0, curW = 0;
    ordered.forEach((t) => {
        if (t.result === 'loss') { curL++; curW = 0; maxLoss = Math.max(maxLoss, curL); }
        else if (t.result === 'win') { curW++; curL = 0; maxWin = Math.max(maxWin, curW); }
        else { curL = 0; curW = 0; }   // breakeven resets both streaks
    });
    return {
        headers: ['Metric', 'Value'],
        rows: [
            ['Total Trades', trades.length],
            ['Max Drawdown', (-maxDD).toFixed(2)],
            ['Max Consecutive Losses', maxLoss],
            ['Max Consecutive Wins', maxWin],
            ['Largest Single Win', Math.max(...pls).toFixed(2)],
            ['Largest Single Loss', Math.min(...pls).toFixed(2)],
            ['Average Trade P&L', (pls.reduce((a, b) => a + b, 0) / pls.length).toFixed(2)],
        ],
    };
}

const BUILDERS = { performance: buildPerformance, detailed: buildDetailed, monthly: buildMonthly, strategy: buildStrategy, risk: buildRisk };
const LABELS = { performance: 'Performance summary', detailed: 'Every trade', monthly: 'Monthly overview', strategy: 'By setup', risk: 'Risk' };
const RANGE_LABEL = { week: 'last 7 days', month: 'last 30 days', quarter: 'last 90 days', year: 'last year', all: 'all time' };

/* ── CSV ───────────────────────────────────────────────────────────────── */

const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const toCSV = ({ headers, rows }) => [headers, ...rows].map((r) => r.map(q).join(',')).join('\n');

function download(csv, filename) {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
}

/* ── Preview ───────────────────────────────────────────────────────────── */

const type = () => document.querySelector('input[name="reportType"]:checked').value;
const rangeText = () => (range === 'custom' ? `${$('startDate').value || '…'} to ${$('endDate').value || '…'}` : RANGE_LABEL[range]);

// Returns { trades, report } for the current choices, or a message explaining why not
function current() {
    if (!allTrades) return { msg: 'Loading your trades…' };
    const trades = applyDateFilter(allTrades);
    if (!trades) return { msg: 'Pick both dates for a custom range.' };
    if (!trades.length) return { msg: `No trades in ${rangeText()}.` };
    return { trades, report: BUILDERS[type()](trades) };
}

function renderPreview() {
    $('previewTitle').textContent = LABELS[type()];
    const c = current();
    if (c.msg) { $('preview').innerHTML = `<div class="empty">${TN.esc(c.msg)}</div>`; $('previewNote').textContent = ''; $('generateBtn').disabled = true; return; }
    const { headers, rows } = c.report;
    $('generateBtn').disabled = false;
    $('previewNote').textContent = `${c.trades.length} trade${c.trades.length === 1 ? '' : 's'} · ${rows.length} row${rows.length === 1 ? '' : 's'} · ${rangeText()}`;
    // Colour only money: P&L columns, or money metrics in the Metric/Value reports
    const isMoney = (r, i) => /P&L/.test(headers[i]) || (headers[0] === 'Metric' && i === 1 && /P&L|Average|Expectancy|Best|Worst|Largest|Drawdown/.test(r[0]));
    $('preview').innerHTML = `<table class="db"><thead><tr>${headers.map((h, i) => `<th class="${/^-?\d+(\.\d+)?%?$/.test(String(rows[0][i])) ? 'num' : ''}">${TN.esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${rows.slice(0, 200).map((r) => `<tr>${r.map((v, i) => {
            const n = typeof v === 'number' || /^-?\d+(\.\d+)?%?$/.test(String(v));
            const cls = n && isMoney(r, i) ? TN.plClass(parseFloat(v)) : '';
            return `<td class="${n ? 'num' : ''} ${cls}" title="${attr(v)}">${TN.esc(v === '' ? '—' : v)}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>
        ${rows.length > 200 ? `<div class="loading-line">…and ${rows.length - 200} more rows in the file.</div>` : ''}`;
}

/* ── Download + recent ─────────────────────────────────────────────────── */

const recentReports = JSON.parse(sessionStorage.getItem('recentReports') || '[]');

function renderRecent() {
    $('recentReportsList').innerHTML = recentReports.length
        ? `<table class="db"><tbody>${recentReports.map((r, i) => `<tr>
            <td class="sym">${TN.esc(r.name)}</td><td class="muted">${TN.esc(r.time)}</td>
            <td><button class="btn-ghost" data-click="reDownload" data-args="[${i}]">Download again</button></td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">Nothing downloaded yet.</div>';
}
function reDownload(i) { download(recentReports[i].csv, recentReports[i].filename); }

function generateReport() {
    const c = current();
    if (c.msg) { $('status').textContent = c.msg; return; }
    const csv = toCSV(c.report);
    const label = range === 'custom' ? `${$('startDate').value}_to_${$('endDate').value}` : range;
    const filename = `${type()}-report-${label}.csv`;
    download(csv, filename);
    recentReports.unshift({ name: `${LABELS[type()]} · ${rangeText()}`, filename, csv, time: new Date().toLocaleString() });
    if (recentReports.length > 10) recentReports.pop();
    sessionStorage.setItem('recentReports', JSON.stringify(recentReports));
    renderRecent();
    $('status').textContent = `Saved ${filename}`;
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

$('types').addEventListener('change', renderPreview);
$('startDate').addEventListener('input', renderPreview);
$('endDate').addEventListener('input', renderPreview);
renderRecent();
renderPreview();
TN.api('/api/trades').then((d) => { allTrades = d.trades || []; renderPreview(); })
    .catch((e) => { $('preview').innerHTML = `<div class="empty"><strong>Couldn't load your trades.</strong>${TN.esc(e.message)}</div>`; });
