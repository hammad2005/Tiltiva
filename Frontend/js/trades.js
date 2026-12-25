/*
 * trades.js — the Journal page (/trades).
 * Loads every trade once, filters in the browser (instant, and symbol search matches
 * partial text), renders a Notion-style table with hover "peeks", and handles
 * single/all delete and CSV import/export. Editing happens on the trade's own page.
 * Needs: actions.js (data-click), shell.js (sidebar + auth guard), ui.js (TN helpers).
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;

let allTrades = [];        // newest first, as the API returns them
let byId = new Map();      // _id → trade
let running = new Map();   // _id → account total after that trade (oldest → newest)
const filters = { type: '', status: '' };   // symbol and date are read from their inputs

/* ── Load ──────────────────────────────────────────────────────────────── */

async function loadTrades() {
    try {
        const data = await TN.api('/api/trades');
        allTrades = data.trades || [];
    } catch (e) {
        $('tradesTableContainer').innerHTML = `<div class="empty"><strong>Couldn't load your trades.</strong>${esc(e.message)}</div>`;
        $('summary').textContent = '';
        return;
    }
    byId = new Map(allTrades.map((t) => [t._id, t]));
    running = new Map();
    let total = 0;
    [...allTrades].reverse().forEach((t) => { total += TN.realPL(t); running.set(t._id, total); });   // real money only

    const won = allTrades.filter((t) => t.result === 'win').length;
    $('summary').innerHTML = allTrades.length
        ? `${allTrades.length} trade${allTrades.length === 1 ? '' : 's'} · <span class="num ${plClass(total)}">${money(total)}</span> net · ${Math.round((won / allTrades.length) * 100)}% won`
        : 'Nothing logged yet.';
    render();
}

/* ── Filters ───────────────────────────────────────────────────────────── */

function setFilter(key, value) {
    filters[key] = value;
    const group = $(key === 'type' ? 'typeFilter' : 'statusFilter');
    group.querySelectorAll('button').forEach((b) => b.classList.toggle('active', JSON.parse(b.dataset.args)[1] === value));
    render();
}

function clearFilters() {
    $('symbolFilter').value = '';
    $('dateFilter').value = '';
    setFilter('type', '');
    setFilter('status', '');
}

// First calendar day a range includes, as 'YYYY-MM-DD' (trade dates are compared as days)
function since(range) {
    if (range === 'today') return TN.localDay(0);
    if (range === 'week') return TN.localDay(6);
    if (range === 'month') return TN.localDay(29);
    return null;
}

function filtered() {
    const q = $('symbolFilter').value.trim().toUpperCase();
    const from = since($('dateFilter').value);
    return allTrades.filter((t) =>
        (!q || (t.symbol || '').includes(q)) &&
        (!filters.type || t.direction === filters.type) &&
        (!filters.status || t.result === filters.status) &&
        (!from || TN.dayKey(t.date) >= from));
}

/* ── Table ─────────────────────────────────────────────────────────────── */

const NOTE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h10l4 4v12H5z"/><path d="M9 12h6M9 16h4"/></svg>';

function hasNotes(t) {
    return t.whatWentRight || t.whatWentWrongI || (t.mistakeTag && t.mistakeTag.length) || (t.brokenRules && t.brokenRules.length) || (t.screenshots && t.screenshots.length) || t.session || t.confidenceLevel || t.emotionAfter;
}

function render() {
    const rows = filtered();
    const isFiltered = rows.length !== allTrades.length || $('symbolFilter').value || $('dateFilter').value || filters.type || filters.status;
    $('view').classList.toggle('filtered', !!isFiltered);

    const net = rows.reduce((s, t) => s + TN.realPL(t), 0);
    const won = rows.filter((t) => t.result === 'win').length;
    $('shown').innerHTML = allTrades.length
        ? `<b>${rows.length}</b>${isFiltered ? ` of ${allTrades.length}` : ''} shown · <b class="${plClass(net)}">${money(net)}</b>${TN.evalNote(rows)}${rows.length ? ` · <b>${Math.round((won / rows.length) * 100)}%</b> won` : ''}`
        : '';

    const box = $('tradesTableContainer');
    if (!allTrades.length) {
        box.innerHTML = `<div class="empty"><strong>No trades yet.</strong>Log one by hand, or bring your history in from a CSV file.
            <div class="page-actions" style="justify-content:center;margin-top:1rem;">
                <button class="btn-secondary" data-click="openCsvPicker">Import CSV</button>
                <a href="/new-trade" class="btn">New trade<span class="arr" aria-hidden="true">→</span></a>
            </div></div>`;
        return;
    }
    if (!rows.length) {
        box.innerHTML = `<div class="empty"><strong>No trades match these filters.</strong><button class="btn-ghost" data-click="clearFilters">Clear filters</button></div>`;
        return;
    }

    box.innerHTML = `<table class="db">
        <thead><tr><th>Date</th><th>Symbol</th><th>Side</th><th>Setup</th><th class="num">Size</th><th class="num">P&amp;L</th><th>Emotion</th><th>Notes</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${rows.map(row).join('')}</tbody></table>`;
}

function row(t) {
    const id = attr(t._id);
    const pl = Number(t.profitLoss) || 0;
    const mistakes = (t.mistakeTag || []).length;
    return `<tr>
        <td class="muted" data-peek="day" data-id="${id}">${TN.date(t.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
        <td class="sym"><a class="sym-peek" href="/trade/${id}" data-peek="symbol" data-id="${id}">${esc(t.symbol)}</a></td>
        <td>${TN.sideTag(t.direction)}</td>
        <td>${t.model ? TN.tag(t.model) : '<span class="muted">—</span>'}</td>
        <td class="num muted">${t.shares ?? '—'}</td>
        <td class="num ${plClass(pl)}" data-peek="pl" data-id="${id}">${t.isEval ? '<span class="eval-tag" title="Eval account: practice money, not counted in P&amp;L totals">eval</span>' : ''}${money(pl)}</td>
        <td>${TN.emotionTag(t.emotionBefore)}</td>
        <td>${hasNotes(t)
            ? `<button class="note-dot${mistakes ? ' has-mistake' : ''}" data-peek="notes" data-id="${id}" aria-label="Notes for ${attr(t.symbol)}">${NOTE_ICON}${mistakes ? mistakes : ''}</button>`
            : '<span class="muted">—</span>'}</td>
        <td class="acts"><div class="acts-in">
            <a class="btn-ghost" href="/trade/${id}">Open</a>
            <button class="btn-ghost danger" data-click="deleteTrade" data-arg="${id}">Delete</button>
        </div></td>
    </tr>`;
}

/* ── Peeks: hover (or focus) a cell to see the detail behind it ─────────── */

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

const PEEKS = {
    day(t) {
        const same = allTrades.filter((x) => dayKey(x.date) === dayKey(t.date));
        const net = same.reduce((s, x) => s + TN.realPL(x), 0);   // real money; eval P&L shown apart
        return `<div class="h">${TN.date(t.date, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            ${same.length} trade${same.length === 1 ? '' : 's'} that day · <span class="m ${net >= 0 ? 'tw' : 'tl'}">${money(net)}</span>${TN.evalNote(same)}`;
    },
    symbol(t) {
        const all = allTrades.filter((x) => x.symbol === t.symbol);
        const pls = all.map((x) => Number(x.profitLoss) || 0);
        const net = pls.reduce((a, b) => a + b, 0);
        const won = all.filter((x) => x.result === 'win').length;
        return `<div class="h">${esc(t.symbol)} in your journal</div>
            <span class="m">${all.length}</span> trade${all.length === 1 ? '' : 's'} · <span class="m">${Math.round((won / all.length) * 100)}%</span> won<br>
            <span class="k">Net</span> <span class="m ${net >= 0 ? 'tw' : 'tl'}">${money(net)}</span>
            · <span class="k">best</span> <span class="m">${money(Math.max(...pls))}</span>
            · <span class="k">worst</span> <span class="m">${money(Math.min(...pls))}</span>`;
    },
    pl(t) {
        const pl = Number(t.profitLoss) || 0;
        const total = running.get(t._id) || 0;
        const lines = [t.isEval
            ? `<span class="k">Account total after this trade</span><br><span class="m ${total >= 0 ? 'tw' : 'tl'}">${money(total)}</span> <span class="eval-note">· eval trade, not counted</span>`
            : `<span class="k">Account total after this trade</span><br><span class="m">${money(total - pl)} ${pl >= 0 ? '+' : '−'} ${money(Math.abs(pl), { sign: false })} = </span><span class="m ${total >= 0 ? 'tw' : 'tl'}">${money(total)}</span>`];
        if (t.entryPrice != null && t.exitPrice != null) lines.push(`<span class="k">Entry → exit</span> <span class="m">${t.entryPrice} → ${t.exitPrice}</span>`);
        if (t.riskRewardRatio) lines.push(`<span class="k">Planned R:R</span> <span class="m">${esc(t.riskRewardRatio)}</span>`);
        if (t.shares && pl) lines.push(`<span class="k">Per share</span> <span class="m">${money(pl / t.shares)}</span>`);
        return lines.map((l) => `<p>${l}</p>`).join('');
    },
    notes(t) {
        const out = [];
        const meta = [t.session && TN.cap(t.session), t.confidenceLevel && `confidence ${t.confidenceLevel}/10`].filter(Boolean).join(' · ');
        if (meta) out.push(`<span class="k">${esc(meta)}</span>`);
        if (t.emotionBefore || t.emotionAfter) out.push(`${esc(TN.cap(t.emotionBefore) || '—')} → ${esc(TN.cap(t.emotionAfter) || '—')}`);
        if (t.mistakeTag && t.mistakeTag.length) out.push(`<span class="tl">Mistakes:</span> ${t.mistakeTag.map(esc).join(', ')}`);
        if (t.brokenRules && t.brokenRules.length) out.push(`<span class="tl">Rules broken:</span> ${t.brokenRules.map(esc).join(', ')}`);
        if (t.screenshots && t.screenshots.length) out.push(`<span class="k">${t.screenshots.length} chart${t.screenshots.length === 1 ? '' : 's'} · open the trade to see</span>`);
        const clip = (s) => esc(s.length > 180 ? s.slice(0, 180) + '…' : s);
        if (t.whatWentRight) out.push(`<span class="tw">Right:</span> ${clip(t.whatWentRight)}`);
        if (t.whatWentWrongI) out.push(`<span class="tl">Wrong:</span> ${clip(t.whatWentWrongI)}`);
        return out.map((l) => `<p>${l}</p>`).join('');
    },
};

const { hide: hidePeek } = TN.peek($('tradesTableContainer'), (el) => {
    const t = byId.get(el.dataset.id);
    return t ? PEEKS[el.dataset.peek](t) : '';
});

/* ── Delete ────────────────────────────────────────────────────────────── */

async function deleteTrade(id) {
    const t = byId.get(id);
    if (!confirm(`Delete ${t ? `${t.symbol} on ${TN.date(t.date)} (${money(t.profitLoss)})` : 'this trade'}? This cannot be undone.`)) return;
    try {
        await TN.api(`/api/trades/${id}`, { method: 'DELETE' });
        TN.toast('Trade deleted');
        loadTrades();
    } catch (e) { alert(e.message || 'Could not delete the trade.'); }
}

async function deleteAllTrades() {
    if (!allTrades.length) { TN.toast('There are no trades to delete.'); return; }
    if (!confirm(`Delete all ${allTrades.length} trades? This cannot be undone.`)) return;
    if (!confirm('Are you sure? Every trade will be permanently deleted.')) return;
    try {
        const data = await TN.api('/api/trades/all', { method: 'DELETE' });
        TN.toast(`Deleted ${data.deleted} trade(s)`);
        loadTrades();
    } catch (e) { alert(e.message || 'Could not delete trades.'); }
}

/* ── Export CSV (the rows currently shown) ─────────────────────────────── */

function exportCSV() {
    const rows = filtered();
    if (!rows.length) { TN.toast('No trades to export.'); return; }
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    // Every field the importer reads, so an export can be imported again as-is
    const headers = ['Date', 'Symbol', 'Direction', 'Strategy', 'Shares', 'P&L', 'Result', 'Session', 'Entry', 'Exit', 'Stop', 'Target', 'Market', 'R:R',
        'Confidence', 'Emotion Before', 'Emotion After', 'Mistakes', 'Rules Broken', 'What Went Right', 'What Went Wrong'];
    const lines = rows.map((t) => [t.date ? t.date.slice(0, 10) : '', t.symbol, t.direction || '', t.model || '', t.shares ?? '', t.profitLoss || 0, t.result || '',
        t.session || '', t.entryPrice ?? '', t.exitPrice ?? '', t.stopLoss ?? '', t.takeProfit ?? '', t.marketCondition || '', t.riskRewardRatio || '',
        t.confidenceLevel ?? '', t.emotionBefore || '', t.emotionAfter || '', (t.mistakeTag || []).join('; '), (t.brokenRules || []).join('; '), t.whatWentRight || '', t.whatWentWrongI || '']);
    const csv = [headers, ...lines].map((r) => r.map(q).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'trades-export.csv'; a.click();
    URL.revokeObjectURL(url);
    TN.toast(`Exported ${rows.length} trade${rows.length === 1 ? '' : 's'}`);
}

/* ── Import CSV ────────────────────────────────────────────────────────── */

// Whole-file CSV parser: commas and line breaks inside quotes stay in the cell, "" is a quote
function parseCSV(text) {
    const rows = []; let row = [], cur = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQ) {
            if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') inQ = false;
            else cur += ch;
        } else if (ch === '"') inQ = true;
        else if (ch === ',') { row.push(cur.trim()); cur = ''; }
        else if (ch === '\n') { row.push(cur.trim()); rows.push(row); row = []; cur = ''; }
        else cur += ch;
    }
    row.push(cur.trim()); rows.push(row);
    return rows.filter((r) => r.some((c) => c));   // drop blank lines
}

// "$182.50" → 182.5, "(50.00)" → -50 (accounting negative), "" → 0
function parseMoney(v) {
    if (v == null || v === '') return 0;
    const s = String(v).trim();
    const negative = s.startsWith('(') && s.endsWith(')');
    const n = parseFloat(s.replace(/[^0-9.\-]/g, ''));
    if (isNaN(n)) return 0;
    return negative ? -Math.abs(n) : n;
}

function importStatus(text, kind) {
    $('importBar').hidden = false;
    $('importBar').className = `callout import-bar${kind ? ' ' + kind : ''}`;
    $('importStatus').textContent = text;
}

async function handleCSVImport(event) {
    const file = event.target.files[0];
    if (!file) return;
    importStatus('Reading CSV…');

    const text = await file.text();
    const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');   // Excel BOM, Windows line endings
    const table = parseCSV(clean);
    event.target.value = '';   // so the same file can be picked again
    if (table.length < 2) { importStatus('The CSV needs a header row and at least one trade.', 'error'); return; }

    const rawHeaders = table[0].map((h) => h.replace(/\s/g, '').toLowerCase());
    const find = (...names) => { for (const n of names) { const i = rawHeaders.indexOf(n); if (i >= 0) return i; } return -1; };
    // Several aliases per field, so exports from different brokers work without renaming columns
    const colMap = {
        date:      find('date','tradedate','dateandtime','datetime','date/time'),
        symbol:    find('symbol','trade/symbol','ticker','instrument','asset'),
        direction: find('direction','type','side','tradetype','trade/direction'),
        strategy:  find('strategy','model','setup','strategyname','trade/model','strat','playbook','setupname'),
        shares:    find('shares','contracts','qty','quantity','size','trade/shares','volume'),
        pl:        find('p&l','pl','pnl','pandl','pnl_usd','plnusd','profit/loss','profitloss','profit','gain','return','netprofit','netpl','net','cumulativepnl','realizedpnl','realizedpl'),
        result:    find('result','status','outcome','trade/result'),
        session:   find('session','trade/session'),
        confidence:find('confidencelevel','confidence_level','confidence'),
        emotionB:  find('emotionbefore','emotion_before','emotionb','before'),
        emotionA:  find('emotionafter','emotion_after','emotiona','after'),
        wentRight: find('whatwentright','went_right','wentright','whatwentwell','went_well'),
        wentWrong: find('whatwentwrong','went_wrong','wentwrong','whatwentbad','went_bad'),
        tradingDay:find('tradingday','week'),
        entry:     find('entry','entryprice','entry_price','open','openprice','avgentry'),
        exit:      find('exit','exitprice','exit_price','close','closeprice','avgexit'),
        stop:      find('stop','stoploss','stop_loss','sl'),
        target:    find('target','takeprofit','take_profit','tp'),
        market:    find('market','marketcondition','market_condition','condition'),
        rr:        find('r:r','rr','riskreward','riskrewardratio','plannedr:r'),
        mistakes:  find('mistakes','mistaketags','mistake_tags','mistake'),
        rules:     find('rulesbroken','brokenrules','rules_broken','rules'),
    };
    if (colMap.symbol < 0) { importStatus(`No Symbol column found. Headers in the file: ${rawHeaders.join(', ')}`, 'error'); return; }

    const rows = table.slice(1);
    let ok = 0, failed = 0;
    for (const r of rows) {
        const get = (key) => (colMap[key] >= 0 ? (r[colMap[key]] || '').trim() : '');
        const pl = colMap.pl >= 0 ? parseMoney(r[colMap.pl]) : 0;
        const strat = get('strategy');
        const tradeData = {
            symbol:     get('symbol').toUpperCase(),
            date:       get('date') || new Date().toISOString().slice(0, 10),
            tradeType:  (get('direction') || 'long').toLowerCase(),
            strategy:   strat || null,
            model:      strat || null,
            shares:     colMap.shares >= 0 ? parseFloat(r[colMap.shares]) || null : null,
            profitLoss: pl,
            status:     get('result').toLowerCase() || (pl > 0 ? 'win' : pl < 0 ? 'loss' : 'breakeven'),   // no result column: use the P&L sign
            entryPrice: get('entry') || null,          // the server turns '' / junk into null
            exitPrice:  get('exit') || null,
            stopLoss:   get('stop') || null,
            takeProfit: get('target') || null,
            marketCondition: get('market') || null,    // the server keeps only known conditions
            notes: {
                riskRewardRatio: get('rr') || null,
                mistakeTags:     get('mistakes') ? get('mistakes').split(/[;|]/).map((s) => s.trim()).filter(Boolean) : [],
                brokenRules:     get('rules') ? get('rules').split(/[;|]/).map((s) => s.trim()).filter(Boolean) : [],
                session:         get('session') || null,
                tradingDay:      get('tradingDay') || null,
                emotionBefore:   get('emotionB') || null,
                emotionAfter:    get('emotionA') || null,
                whatWentRight:   get('wentRight') || null,
                whatWentWrong:   get('wentWrong') || null,
                confidenceLevel: colMap.confidence >= 0 ? parseInt(r[colMap.confidence]) || null : null,
            },
        };
        if (!tradeData.symbol) { failed++; continue; }
        try { await TN.api('/api/trades', { method: 'POST', body: JSON.stringify(tradeData) }); ok++; }
        catch { failed++; }
        importStatus(`Importing ${ok + failed} of ${rows.length}…`);
    }

    importStatus(`Imported ${ok} trade${ok === 1 ? '' : 's'}${failed ? `, skipped ${failed} (no symbol or rejected by the server)` : ''}.`, ok ? 'success' : 'error');
    if (ok) loadTrades();
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

function openCsvPicker() { $('csvFileInput').click(); }
function openCsvInfo() { $('csvInfoOverlay').classList.add('open'); }
function closeCsvInfo() { $('csvInfoOverlay').classList.remove('open'); }
function closeOverlayOnBackdrop(overlay, event) {
    if (event.target !== overlay) return;
    overlay.classList.remove('open');
}
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeCsvInfo();
});

// Click anywhere on a row (except its buttons and links) to open the trade's page
$('tradesTableContainer').addEventListener('click', (e) => {
    if (e.target.closest('button, a, input')) return;
    const link = e.target.closest('tr')?.querySelector('a.sym-peek');
    if (link) window.location.href = link.href;
});
// "/" jumps to the search box, as in most tools
document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.target.closest('input, textarea, select') || document.querySelector('.modal-scrim.open')) return;
    e.preventDefault();
    $('symbolFilter').focus();
});

$('symbolFilter').addEventListener('input', render);
$('dateFilter').addEventListener('change', render);

loadTrades();
