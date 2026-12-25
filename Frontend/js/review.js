/*
 * review.js — the Weekly review page (/review).
 * Loads every trade once, then shows one Monday–Sunday week: the numbers against the
 * week before, each day, best and worst trade, what worked, what mistakes and broken
 * rules cost, and the notes you wrote. Weeks are worked out on UTC day keys
 * (trade dates are stored as UTC midnight), so a week never shifts with the timezone.
 * #YYYY-MM-DD (any day in the week) picks the week; ← → keys move between weeks.
 * Needs: actions.js, shell.js, ui.js.
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;
const pl = (t) => Number(t.profitLoss) || 0;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const dayKey = (t) => String(t.date).slice(0, 10);
const DAY = 864e5;

let trades = [];
let weekStart = null;   // ms, UTC midnight of a Monday

// Monday (UTC midnight) of the week containing a YYYY-MM-DD key
function mondayOf(key) {
    const d = new Date(`${key}T00:00:00Z`);
    return d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY;
}
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDay = (ms, o) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const inWeek = (ws) => trades.filter((t) => { const k = dayKey(t); return k >= keyOf(ws) && k < keyOf(ws + 7 * DAY); });

/* ── Navigation ────────────────────────────────────────────────────────── */

function go(ms) { history.replaceState(null, '', `#${keyOf(ms)}`); weekStart = ms; render(); }
function prevWeek() { go(weekStart - 7 * DAY); }
function nextWeek() { if (weekStart + 7 * DAY <= mondayOf(todayKey())) go(weekStart + 7 * DAY); }
// This week if it has trades yet, otherwise the most recent week that does
function latestWeek() {
    const now = mondayOf(todayKey());
    const last = trades.length ? mondayOf(dayKey(trades[0])) : now;
    go(inWeek(now).length || !trades.length ? now : Math.min(now, last));
}
// A typed or linked #date (and Back/Forward) picks that week; go() uses replaceState, which doesn't fire this
window.addEventListener('hashchange', () => {
    const k = location.hash.slice(1);
    if (/^\d{4}-\d{2}-\d{2}$/.test(k)) { weekStart = mondayOf(k); render(); }
});
document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft') prevWeek();
    if (e.key === 'ArrowRight') nextWeek();
});

/* ── Render ────────────────────────────────────────────────────────────── */

const link = (t, sub) => `<a class="line" href="/trade/${attr(t._id)}"><span class="l">${esc(t.symbol)} <span class="muted">· ${esc(fmtDay(new Date(dayKey(t) + 'T00:00:00Z').getTime(), { weekday: 'short' }))}${t.model ? ` · ${esc(t.model)}` : ''}</span>${sub ? `<span class="s">${sub}</span>` : ''}</span><span class="num ${plClass(pl(t))}">${money(pl(t))}</span></a>`;
const stat = (label, value, cls, sub) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${cls || ''}">${value}</div><div class="stat-sub">${sub || '&nbsp;'}</div></div>`;
const winRate = (ts) => (ts.length ? (ts.filter((t) => t.result === 'win').length / ts.length) * 100 : 0);

// Group by a label; rows sorted best net first
function groupBy(ts, labelsOf) {
    const g = {};
    ts.forEach((t) => labelsOf(t).forEach((k) => { (g[k] = g[k] || []).push(t); }));
    return Object.entries(g).map(([k, list]) => ({ k, list, net: sum(list.map(pl)) })).sort((a, b) => b.net - a.net);
}

function render() {
    const ws = weekStart, we = ws + 6 * DAY;
    const sameMonth = fmtDay(ws, { month: 'short' }) === fmtDay(we, { month: 'short' });
    $('title').textContent = `Week of ${fmtDay(ws, { month: 'short', day: 'numeric' })} – ${sameMonth ? fmtDay(we, { day: 'numeric' }) : fmtDay(we, { month: 'short', day: 'numeric' })}`;
    document.title = `${$('title').textContent} - Tiltiva`;
    $('title').textContent += '.';

    const ts = inWeek(ws).sort((a, b) => dayKey(a).localeCompare(dayKey(b)));
    const prev = inWeek(ws - 7 * DAY);
    const net = sum(ts.map(TN.realPL)), prevNet = sum(prev.map(TN.realPL));   // money is real money; eval shown apart

    if (!ts.length) {
        $('summary').textContent = 'No trades this week.';
        const earlier = trades.find((t) => dayKey(t) < keyOf(ws));
        $('content').innerHTML = `<div class="card empty"><strong>Nothing logged ${fmtDay(ws, { month: 'short', day: 'numeric' })} – ${fmtDay(we, { month: 'short', day: 'numeric' })}.</strong>
            ${earlier ? `Your last trade before this was ${TN.date(earlier.date)}.<div style="margin-top:0.75rem"><button class="btn-secondary" data-click="latestWeek">Go to the latest week with trades</button></div>`
                      : trades.length ? 'This is before your first trade.' : '<a href="/new-trade">Log your first trade</a> and it shows up here.'}</div>`;
        return;
    }

    $('summary').innerHTML = `${ts.length} trade${ts.length === 1 ? '' : 's'} · <span class="${plClass(net)}">${money(net)}</span>${TN.evalNote(ts)} · ${winRate(ts).toFixed(0)}% won`;

    // Stats
    // Real money over real trades: an eval trade adds nothing to the net, so it can't count in the divisor either
    const real = (list) => list.filter((t) => !t.isEval);
    const avg = real(ts).length ? net / real(ts).length : 0;
    const allAvg = real(trades).length ? sum(trades.map(TN.realPL)) / real(trades).length : 0;
    const byDay = {};
    ts.forEach((t) => { byDay[dayKey(t)] = (byDay[dayKey(t)] || 0) + TN.realPL(t); });
    const bestDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    const delta = (a, b, f) => (b === 0 && !prev.length ? 'no trades the week before' : `${a - b >= 0 ? '+' : '−'}${f(Math.abs(a - b))} vs the week before`);
    const stats = `<section class="stats">
        ${stat('Net P&amp;L', money(net), plClass(net), delta(net, prevNet, (v) => money(v, { sign: false })))}
        ${stat('Win rate', `${winRate(ts).toFixed(0)}%`, '', prev.length ? delta(winRate(ts), winRate(prev), (v) => `${v.toFixed(0)} pts`) : 'no trades the week before')}
        ${stat('Trades', ts.length, '', `${Object.keys(byDay).length} day${Object.keys(byDay).length === 1 ? '' : 's'} traded`)}
        ${stat('Avg per trade', money(avg), plClass(avg), `your usual ${money(allAvg)}`)}
        ${stat('Best day', money(bestDay[1]), plClass(bestDay[1]), esc(fmtDay(new Date(bestDay[0] + 'T00:00:00Z').getTime(), { weekday: 'long' })))}
    </section>`;

    // Day by day
    const maxAbs = Math.max(1, ...Object.values(byDay).map(Math.abs));
    const days = [...Array(7)].map((_, i) => {
        const ms = ws + i * DAY, k = keyOf(ms), list = ts.filter((t) => dayKey(t) === k), v = byDay[k] || 0;
        if (i >= 5 && !list.length) return '';   // weekends only when traded
        const w = (Math.abs(v) / maxAbs) * 50;
        return `<div class="dayrow${list.length ? '' : ' off'}"><span class="d">${esc(fmtDay(ms, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>
            <span class="n">${list.length ? `${list.length} trade${list.length === 1 ? '' : 's'}` : '—'}</span>
            <span class="bar">${list.length ? `<i class="${v >= 0 ? 'pos' : 'neg'}" style="width:${w.toFixed(1)}%"></i>` : ''}</span>
            <span class="num ${list.every((t) => t.isEval) ? 'eval-note' : plClass(v)}">${!list.length ? '' : list.every((t) => t.isEval) ? 'eval' : money(v)}</span></div>`;
    }).join('');

    // Best / worst
    const best = ts.reduce((a, b) => (pl(b) > pl(a) ? b : a)), worst = ts.reduce((a, b) => (pl(b) < pl(a) ? b : a));

    // What worked
    const top = (rows, label) => (rows.length && rows[0].net > 0 ? `<div class="k">${label}</div><div class="line"><span class="l">${esc(TN.cap(rows[0].k))}<span class="s">${rows[0].list.length} trade${rows[0].list.length === 1 ? '' : 's'} · ${winRate(rows[0].list).toFixed(0)}% won</span></span><span class="num win">${money(rows[0].net)}</span></div>` : '');
    const worked = [
        top(groupBy(ts, (t) => (t.model ? [t.model] : [])), 'Setup'),
        top(groupBy(ts, (t) => (t.marketCondition ? [t.marketCondition] : [])), 'Market'),
        top(groupBy(ts, (t) => (t.emotionBefore ? [t.emotionBefore] : [])), 'Going in feeling'),
        top(groupBy(ts, (t) => (t.session ? [t.session] : [])), 'Session'),
    ].join('') || '<p class="note">Nothing finished in the green this week.</p>';

    // What it cost
    const mistakes = groupBy(ts, (t) => t.mistakeTag || []).sort((a, b) => a.net - b.net);
    const rules = groupBy(ts, (t) => t.brokenRules || []).sort((a, b) => a.net - b.net);
    const clean = ts.filter((t) => !(t.mistakeTag || []).length && !(t.brokenRules || []).length);
    const messy = ts.filter((t) => !clean.includes(t));
    const costRow = (r, cls) => `<div class="line"><span class="l"><span class="tag ${cls}">${esc(r.k)}</span><span class="s">${r.list.length}× this week</span></span><span class="num ${plClass(r.net)}">${money(r.net)}</span></div>`;
    const cost = !messy.length ? '<p class="note">No mistakes tagged and no rules broken. A clean week.</p>' : `<div class="split">
            <div><b class="${plClass(sum(clean.map(pl)))}">${money(sum(clean.map(pl)))}</b><span>${clean.length} clean trade${clean.length === 1 ? '' : 's'}</span></div>
            <div><b class="${plClass(sum(messy.map(pl)))}">${money(sum(messy.map(pl)))}</b><span>${messy.length} with a mistake or broken rule</span></div>
        </div>
        ${mistakes.length ? `<div class="k">Mistakes</div>${mistakes.map((r) => costRow(r, 't-red')).join('')}` : ''}
        ${rules.length ? `<div class="k">Rules broken</div>${rules.map((r) => costRow(r, 't-yellow')).join('')}` : ''}
`;

    // Your notes
    const notes = ts.filter((t) => t.whatWentWrongI || t.whatWentRight).slice(-6).reverse().map((t) => {
        const text = t.whatWentWrongI || t.whatWentRight;
        return `<div class="quote">${esc(text.length > 220 ? text.slice(0, 220) + '…' : text)}<a href="/trade/${attr(t._id)}">${esc(t.symbol)} · ${esc(TN.date(t.date))} · ${money(pl(t))}</a></div>`;
    }).join('');

    $('content').innerHTML = `${stats}
        <div class="grid">
            <div class="col">
                <section class="card"><div class="card-head"><h2 class="card-title">Day by day</h2><span class="card-note">Mon – Sun</span></div><div class="card-body days">${days}</div></section>
                <section class="card"><div class="card-head"><h2 class="card-title">Every trade</h2><span class="card-note">${ts.length}</span></div><div class="card-body lines">${ts.map((t) => link(t, [TN.cap(t.direction), t.emotionBefore && TN.cap(t.emotionBefore)].filter(Boolean).join(' · '))).join('')}</div></section>
                ${notes ? `<section class="card"><div class="card-head"><h2 class="card-title">In your own words</h2><span class="card-note">from your notes</span></div><div class="card-body">${notes}</div></section>` : ''}
            </div>
            <div class="col">
                <section class="card"><div class="card-head"><h2 class="card-title">Best and worst</h2></div><div class="card-body lines">
                    <div class="k">Best trade</div>${link(best)}
                    ${worst !== best ? `<div class="k">Worst trade</div>${link(worst, (worst.mistakeTag || []).length ? `tagged: ${worst.mistakeTag.map(esc).join(', ')}` : '')}` : ''}
                </div></section>
                <section class="card"><div class="card-head"><h2 class="card-title">What worked</h2><span class="card-note">best net this week</span></div><div class="card-body lines">${worked}</div></section>
                <section class="card"><div class="card-head"><h2 class="card-title">What it cost</h2></div><div class="card-body lines">${cost}</div></section>
            </div>
        </div>`;
}

/* ── Load ──────────────────────────────────────────────────────────────── */

(async () => {
    try { trades = (await TN.api('/api/trades')).trades || []; }   // newest first
    catch (e) { $('content').innerHTML = `<div class="card empty"><strong>Couldn't load your trades.</strong>${esc(e.message)}</div>`; return; }
    const fromHash = /^\d{4}-\d{2}-\d{2}$/.test(location.hash.slice(1)) ? location.hash.slice(1) : null;
    if (fromHash) go(mondayOf(fromHash)); else latestWeek();
})();
