/*
 * calendar.js — the Calendar page (/calendar).
 * One month grid (weeks start Sunday) with each trading day tinted by its P&L, a weekly
 * total column, month stats, and a hover peek listing the day's trades (TN.peek, ui.js).
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;
const pl = (t) => Number(t.profitLoss) || 0;
const sum = (a) => a.reduce((x, y) => x + y, 0);

let currentDate = new Date();
currentDate.setDate(1);
let tradesData = [];
let byDay = {};   // 'YYYY-MM-DD' → trades (all months)

// Trade dates are stored as UTC midnight of the chosen day, so the first 10 chars are the day
const keyOf = (d) => String(d).slice(0, 10);
const keyFor = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
// +105 / −1.2k: fits a phone-width day cell
const compact = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.abs(v) >= 1000 ? (Math.abs(v) / 1000).toFixed(1) + 'k' : Math.round(Math.abs(v)));
const longDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }); };

async function loadTrades() {
    try {
        tradesData = (await TN.api('/api/trades')).trades || [];
    } catch (e) {
        $('calendarContent').innerHTML = `<div class="empty" style="grid-column:1/-1"><strong>Couldn't load your trades.</strong>${esc(e.message)}</div>`;
        return;
    }
    byDay = {};
    tradesData.forEach((t) => (byDay[keyOf(t.date)] = byDay[keyOf(t.date)] || []).push(t));
    renderCalendar();
}

function stat(label, value, cls, sub) {
    return `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${cls}">${value}</div><div class="stat-sub">${sub}</div></div>`;
}

function renderCalendar() {
    const year = currentDate.getFullYear(), month = currentDate.getMonth();
    $('currentMonth').textContent = currentDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prefix = keyFor(year, month, 1).slice(0, 7);
    const monthDays = Object.keys(byDay).filter((k) => k.startsWith(prefix)).sort();
    const monthTrades = monthDays.flatMap((k) => byDay[k]);
    const dayNet = Object.fromEntries(monthDays.map((k) => [k, sum(byDay[k].map(TN.realPL))]));   // real money; eval shown apart
    const maxAbs = Math.max(1, ...Object.values(dayNet).map(Math.abs));

    // Month stats
    const wins = monthTrades.filter((t) => t.result === 'win').length;
    const net = sum(monthTrades.map(TN.realPL));
    const green = monthDays.filter((k) => dayNet[k] > 0).length;
    const realDays = monthDays.filter((k) => byDay[k].some((t) => !t.isEval)).length;   // eval-only days aren't real trading days
    const best = monthDays.reduce((a, k) => (a === null || dayNet[k] > dayNet[a] ? k : a), null);
    const worst = monthDays.reduce((a, k) => (a === null || dayNet[k] < dayNet[a] ? k : a), null);
    const short = (k) => (k ? TN.date(k + 'T12:00:00Z', { month: 'short', day: 'numeric' }) : '—');
    $('summary').textContent = monthTrades.length
        ? `${monthTrades.length} trade${monthTrades.length === 1 ? '' : 's'} over ${monthDays.length} day${monthDays.length === 1 ? '' : 's'}`
        : 'No trades this month.';
    $('stats').innerHTML =
        stat('Net P&amp;L', money(net), plClass(net), `${monthTrades.length} trades${TN.evalNote(monthTrades)}`) +
        stat('Win rate', monthTrades.length ? `${((wins / monthTrades.length) * 100).toFixed(1)}%` : '—', '', `${wins} won`) +
        stat('Green days', realDays ? `${green} / ${realDays}` : '—', '', 'days that ended up') +
        stat('Best day', best && dayNet[best] > 0 ? money(dayNet[best]) : '—', best && dayNet[best] > 0 ? 'win' : '', best && dayNet[best] > 0 ? short(best) : 'no green day') +
        stat('Worst day', worst && dayNet[worst] < 0 ? money(dayNet[worst]) : '—', worst && dayNet[worst] < 0 ? 'loss' : '', worst && dayNet[worst] < 0 ? short(worst) : 'no red day');

    // Grid: 6 rows × (7 days + week total)
    const todayKey = keyFor(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let html = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="cal-h">${d}</div>`).join('') + '<div class="cal-h wk">Week</div>';
    const start = new Date(year, month, 1 - firstDay);
    for (let w = 0; w < 6; w++) {
        const weekKeys = [];
        for (let d = 0; d < 7; d++) {
            const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
            const k = keyFor(day.getFullYear(), day.getMonth(), day.getDate());
            const out = day.getMonth() !== month;
            const ts = out ? [] : byDay[k] || [];
            if (!out) weekKeys.push(k);
            const v = dayNet[k];
            const tint = ts.length && v !== 0
                ? `background:${v > 0 ? `rgba(106,167,127,${(0.1 + 0.35 * Math.abs(v) / maxAbs).toFixed(2)})` : `rgba(224,139,124,${(0.12 + 0.38 * Math.abs(v) / maxAbs).toFixed(2)})`};`
                : '';
            html += `<div class="day${out ? ' out' : ''}${k === todayKey ? ' today' : ''}${ts.length ? ' has' : ''}"${ts.length ? ` data-peek="day" data-k="${k}" tabindex="0" style="${tint}"` : ''}>
                <span class="n">${day.getDate()}</span>
                ${ts.length ? `<span class="dots">${ts.map((t) => `<i class="${t.result === 'win' ? 'w' : t.result === 'loss' ? 'l' : ''}"></i>`).join('')}</span>
                <span class="cnt">${ts.length} trade${ts.length === 1 ? '' : 's'}</span>
                ${ts.every((t) => t.isEval)
                    ? `<span class="pl eval-note" title="Eval trades only: not counted">${money(sum(ts.map(pl)))} eval</span><span class="pl-s eval-note">eval</span>`
                    : `<span class="pl ${plClass(v)}">${money(v)}</span><span class="pl-s ${plClass(v)}">${compact(v)}</span>`}` : ''}
            </div>`;
        }
        const wTrades = weekKeys.flatMap((k) => byDay[k] || []);
        const wNet = sum(wTrades.map(TN.realPL));
        html += `<div class="wk-cell"${wTrades.length ? ` data-peek="week" data-keys="${weekKeys.join(',')}"` : ''}>${wTrades.length
            ? `<span class="cnt">${wTrades.length} trade${wTrades.length === 1 ? '' : 's'}</span><span class="pl ${plClass(wNet)}">${money(wNet)}</span>` : ''}</div>`;
    }
    $('calendarContent').innerHTML = html;
}

/* ── Peeks ─────────────────────────────────────────────────────────────── */

const m = (v) => `<span class="m ${v > 0 ? 'tw' : v < 0 ? 'tl' : ''}">${money(v)}</span>`;

TN.peek($('calendarContent'), (el) => {
    if (el.dataset.peek === 'day') {
        const ts = byDay[el.dataset.k] || [];
        const mistakes = ts.flatMap((t) => t.mistakeTag || []);
        return `<div class="h">${longDate(el.dataset.k)}</div>
            ${ts.map((t) => `<div>${esc(t.symbol)} <span class="k">${esc(t.direction || '')}${t.model ? ' · ' + esc(t.model) : ''}${t.emotionBefore ? ' · ' + esc(t.emotionBefore) : ''}</span> ${m(pl(t))}${t.isEval ? ' <span class="eval-note">eval</span>' : ''}</div>`).join('')}
            <p><span class="k">Day total</span> ${m(sum(ts.map(TN.realPL)))}${TN.evalNote(ts)}${mistakes.length ? ` · <span class="tl">${mistakes.length} mistake${mistakes.length === 1 ? '' : 's'}:</span> ${esc([...new Set(mistakes)].join(', '))}` : ''}</p>`;
    }
    const keys = el.dataset.keys.split(',').filter((k) => byDay[k]);
    const nets = keys.map((k) => sum(byDay[k].map(TN.realPL)));   // real money, like the week cell
    return `<div class="h">Week of ${TN.date(el.dataset.keys.split(',')[0] + 'T12:00:00Z')}</div>
        ${keys.map((k, i) => `<div><span class="k">${TN.date(k + 'T12:00:00Z', { weekday: 'short' })}</span> ${byDay[k].length}× ${m(nets[i])}</div>`).join('')}
        <p><span class="k">Green days</span> <span class="m">${nets.filter((v) => v > 0).length}/${keys.filter((k) => byDay[k].some((t) => !t.isEval)).length}</span>${TN.evalNote(keys.flatMap((k) => byDay[k]))}</p>`;
});

/* ── Navigation ────────────────────────────────────────────────────────── */

function previousMonth() { currentDate.setMonth(currentDate.getMonth() - 1); renderCalendar(); }
function nextMonth() { currentDate.setMonth(currentDate.getMonth() + 1); renderCalendar(); }
function thisMonth() { currentDate = new Date(); currentDate.setDate(1); renderCalendar(); }

document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft') previousMonth();
    else if (e.key === 'ArrowRight') nextMonth();
});

loadTrades();
