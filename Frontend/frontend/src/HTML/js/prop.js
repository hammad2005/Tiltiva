/*
 * prop.js — the Prop firms page (/prop).
 * Accounts come with their entries (fees, resets, activation, data, other, payouts).
 * Every total is worked out here from those entries:
 *   spent          everything that isn't a payout
 *   pass rate      evaluations passed ÷ evaluations finished (passed or failed)
 *   cost / funded  everything spent ÷ evaluations passed: what one funded account really cost
 * Needs: chart.umd.js, actions.js, shell.js, ui.js.
 */

function logout() { localStorage.removeItem('token'); window.location.href = '/login'; }

const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const abs$ = (v) => money(v, { sign: false });
// Whole dollars for the big numbers up top, so they fit on a phone
const whole = (v, sign = true) => (v < 0 ? '−' : sign && v > 0 ? '+' : '') + TN.sym + Math.abs(Math.round(v)).toLocaleString('en-US');
const day = (d) => String(d).slice(0, 10);
const fmtDay = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(day(d) + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const TYPE_LABEL = { fee: 'Evaluation fee', reset: 'Reset', activation: 'Activation', data: 'Data / platform', other: 'Other cost', payout: 'Payout' };
const STATUS_TAG = { active: 't-blue', passed: 't-green', failed: 't-red', closed: 't-gray' };
const KIND_LABEL = { futures: 'Futures', cfd: 'CFD' };

let accounts = [];
let editingId = null;
let chart = null;

// Money totals for one account (or any list of entries)
function totals(entries) {
    const out = sum(entries.filter((e) => e.type !== 'payout').map((e) => e.amount));
    const paid = sum(entries.filter((e) => e.type === 'payout').map((e) => e.amount));
    return { out, paid, net: paid - out };
}
const passed = (a) => a.stage === 'funded' || a.status === 'passed';
const failedEval = (a) => a.stage === 'evaluation' && a.status === 'failed';

/* ── Load + render ─────────────────────────────────────────────────────── */

async function load() {
    try { accounts = (await TN.api('/api/prop')).accounts || []; }
    catch (e) { $('summary').textContent = `Couldn't load your accounts: ${e.message}`; return; }
    render();
}

function render() {
    $('firmList').innerHTML = [...new Set(accounts.map((a) => a.firm))].map((f) => `<option value="${attr(f)}">`).join('');
    if (!accounts.length) {
        $('summary').textContent = 'Track what prop firms cost you and what they paid.';
        $('content').innerHTML = `<section class="card"><div class="empty"><strong>No accounts yet.</strong>
            Add each evaluation you buy, with its fee. Log resets and payouts as they happen, and this page shows whether prop trading is paying you, and what one funded account really costs.
            <div style="margin-top:1rem"><button class="btn" data-click="openNew">Add your first account<span class="arr" aria-hidden="true">→</span></button></div></div></section>`;
        return;
    }

    const all = totals(accounts.flatMap((a) => a.entries));
    const nPassed = accounts.filter(passed).length, nFailed = accounts.filter(failedEval).length;
    const finished = nPassed + nFailed;
    const funded = accounts.filter((a) => a.stage === 'funded' && a.status === 'active').length;
    const payouts = accounts.flatMap((a) => a.entries).filter((e) => e.type === 'payout').length;

    $('summary').innerHTML = `${accounts.length} account${accounts.length === 1 ? '' : 's'} · ${funded} funded and active · <span class="${plClass(all.net)}">${money(all.net)}</span> net`;

    const stat = (label, value, cls, sub) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${cls || ''}">${value}</div><div class="stat-sub">${sub}</div></div>`;
    $('content').innerHTML = `
        <section class="stats">
            ${stat('Spent', whole(all.out, false), all.out ? 'loss' : '', 'fees, resets, data')}
            ${stat('Paid out', whole(all.paid, false), all.paid ? 'win' : '', `${payouts} payout${payouts === 1 ? '' : 's'}`)}
            ${stat('Net', whole(all.net), plClass(all.net), all.out ? `${all.net >= 0 ? '+' : '−'}${Math.abs(Math.round((all.net / all.out) * 100))}% on what you spent` : '&nbsp;')}
            ${stat('Pass rate', finished ? `${Math.round((nPassed / finished) * 100)}%` : '—', '', finished ? `${nPassed} of ${finished} finished evaluations` : 'no evaluations finished yet')}
            ${stat('Cost per funded account', nPassed ? whole(all.out / nPassed, false) : '—', '', nPassed ? 'everything spent ÷ evaluations passed' : 'pass one to see this')}
        </section>

        <section class="card" style="margin-top:1.25rem">
            <div class="card-head"><h2 class="card-title">Running net</h2><span class="card-note">payouts minus everything spent, over time</span></div>
            <div class="chart-box"><canvas id="netChart" role="img" aria-label="Running net of payouts minus costs"></canvas></div>
        </section>

        <section class="card" style="margin-top:1.25rem">
            <div class="card-head"><h2 class="card-title">Accounts</h2><span class="card-note">click one to log fees and payouts</span></div>
            <div class="table-wrap"><table class="db">
                <thead><tr><th>Firm</th><th class="num">Size</th><th>Type</th><th>Stage</th><th>Status</th><th class="num">Spent</th><th class="num">Paid out</th><th class="num">Net</th><th>Started</th></tr></thead>
                <tbody>${accounts.map((a, i) => {
                    const t = totals(a.entries);
                    return `<tr data-click="openAccount" data-arg="${attr(a._id)}" data-peek="acc" data-i="${i}">
                        <td>${esc(a.firm)}${a.label ? `<span class="sub">${esc(a.label)}</span>` : ''}</td>
                        <td class="num">${a.size ? abs$(a.size).replace(/\.00$/, '') : '—'}</td>
                        <td>${KIND_LABEL[a.kind] || '<span class="muted">—</span>'}</td>
                        <td>${TN.cap(a.stage)}</td>
                        <td>${TN.tag(a.status, STATUS_TAG[a.status])}</td>
                        <td class="num ${t.out ? 'money-out' : 'muted'}">${t.out ? abs$(t.out) : '—'}</td>
                        <td class="num ${t.paid ? 'win' : 'muted'}">${t.paid ? abs$(t.paid) : '—'}</td>
                        <td class="num ${plClass(t.net)}">${money(t.net)}</td>
                        <td class="muted">${a.startDate ? fmtDay(a.startDate) : '—'}</td></tr>`;
                }).join('')}</tbody></table></div>
        </section>`;
    drawChart();
}

function drawChart() {
    const entries = accounts.flatMap((a) => a.entries.map((e) => ({ ...e, firm: a.firm }))).sort((x, y) => day(x.date).localeCompare(day(y.date)));
    if (!entries.length) { $('netChart').closest('.card').hidden = true; return; }
    let run = 0;
    const points = entries.map((e) => (run += e.type === 'payout' ? e.amount : -e.amount, +run.toFixed(2)));
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    Chart.defaults.font.family = "'DM Mono', ui-monospace, monospace";
    Chart.defaults.font.size = 11;
    Chart.defaults.color = css('--faint');
    if (chart) chart.destroy();
    chart = new Chart($('netChart'), {
        type: 'line',
        data: { labels: entries.map((e) => fmtDay(e.date)), datasets: [{ data: points, borderColor: run >= 0 ? css('--win') : css('--loss'), stepped: true, fill: false }] },
        options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
            interaction: { mode: 'index', intersect: false },
            elements: { point: { radius: 0, hoverRadius: 4 }, line: { borderWidth: 1.6 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: css('--pop'), padding: 9, cornerRadius: 6, displayColors: false,
                    callbacks: {
                        title: (items) => items[0].label,
                        label: (c) => { const e = entries[c.dataIndex]; return `${TYPE_LABEL[e.type]} · ${e.firm}: ${e.type === 'payout' ? '+' : '−'}${abs$(e.amount)}`; },
                        afterLabel: (c) => `Running net ${money(c.raw)}`,
                    },
                },
            },
            scales: {
                x: { display: false },
                y: { border: { display: false }, grid: { color: (c) => (c.tick.value === 0 ? css('--tick') : css('--hover')) }, ticks: { maxTicksLimit: 5, callback: (v) => (v < 0 ? '−' : '') + TN.sym + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) } },
            },
        },
    });
}
document.addEventListener('themechange', () => { if (accounts.length) render(); });

// Hover a row: where the money went
TN.peek($('content'), (el) => {
    if (el.dataset.peek !== 'acc') return '';
    const a = accounts[+el.dataset.i];
    if (!a || !a.entries.length) return a ? `<div class="h">${esc(a.firm)}</div><div class="k">Nothing logged yet. Click to add the fee.</div>` : '';
    const by = {};
    a.entries.forEach((e) => { by[e.type] = (by[e.type] || 0) + e.amount; });
    return `<div class="h">${esc(a.firm)}${a.label ? ` · ${esc(a.label)}` : ''}</div>` + Object.entries(by).map(([type, v]) =>
        `<div><span class="k">${TYPE_LABEL[type]}</span> <span class="m ${type === 'payout' ? 'tw' : 'tl'}">${type === 'payout' ? '+' : '−'}${abs$(v)}</span></div>`).join('');
});

/* ── Account modal ─────────────────────────────────────────────────────── */

function showMsg(text) { $('accMsg').textContent = text; $('accMsg').hidden = !text; }

function openNew() {
    editingId = null;
    $('accForm').reset();
    $('accTitle').textContent = 'New account';
    $('startDate').value = today();
    $('feeField').hidden = false;
    $('moneySection').hidden = $('deleteAcc').hidden = true;
    $('accSave').textContent = 'Add account';
    showMsg('');
    $('accModal').classList.add('open');
    $('firm').focus();
}

function openAccount(id) {
    const a = accounts.find((x) => x._id === id);
    if (!a) return;
    editingId = id;
    $('accTitle').textContent = a.label ? `${a.firm} · ${a.label}` : a.firm;
    $('firm').value = a.firm;
    $('label').value = a.label || '';
    $('size').value = a.size ?? '';
    $('kind').value = a.kind || '';
    $('stage').value = a.stage;
    $('status').value = a.status;
    $('startDate').value = a.startDate ? day(a.startDate) : '';
    $('notes').value = a.notes || '';
    $('feeField').hidden = true;
    $('moneySection').hidden = $('deleteAcc').hidden = false;
    $('accSave').textContent = 'Save details';
    $('entryAmount').value = $('entryNote').value = '';
    $('entryDate').value = today();
    renderEntries(a);
    showMsg('');
    $('accModal').classList.add('open');
}

function renderEntries(a) {
    const t = totals(a.entries);
    $('accTotals').innerHTML = a.entries.length ? `−${abs$(t.out)} · +${abs$(t.paid)} · <span class="${plClass(t.net)}">${money(t.net)}</span>` : '';
    const list = [...a.entries].sort((x, y) => day(y.date).localeCompare(day(x.date)));
    $('entries').innerHTML = list.length ? list.map((e) => `
        <div class="entry">
            <span class="d">${fmtDay(e.date, { month: 'short', day: 'numeric' })}</span>
            <span>${TYPE_LABEL[e.type]}</span>
            <span class="n">${esc(e.note || '')}</span>
            <span class="num ${e.type === 'payout' ? 'win' : 'money-out'}">${e.type === 'payout' ? '+' : '−'}${abs$(e.amount)}</span>
            <button type="button" class="btn-ghost danger" data-click="deleteEntry" data-arg="${attr(e._id)}" aria-label="Remove ${attr(TYPE_LABEL[e.type])} of ${attr(abs$(e.amount))}">×</button>
        </div>`).join('') : '<div class="entries-empty">Nothing logged yet. Add the evaluation fee below.</div>';
}

function closeModal() { $('accModal').classList.remove('open'); }
function closeOnBackdrop(scrim, event) { if (event.target === scrim) closeModal(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// Replace one account in the list with the server's copy and redraw
function updated(account) {
    const i = accounts.findIndex((a) => a._id === account._id);
    if (i >= 0) accounts[i] = account; else accounts.unshift(account);
    render();
}

$('accForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const firm = $('firm').value.trim();
    if (!firm) { showMsg('Add the firm name.'); $('firm').focus(); return; }
    const body = {
        firm,
        label: $('label').value.trim(),
        size: $('size').value === '' ? '' : Number($('size').value),
        kind: $('kind').value,
        stage: $('stage').value,
        status: $('status').value,
        startDate: $('startDate').value,
        notes: $('notes').value.trim(),
    };
    const fee = parseFloat($('firstFee').value);
    $('accSave').disabled = true;
    try {
        if (editingId) {
            updated((await TN.api(`/api/prop/${editingId}`, { method: 'PUT', body: JSON.stringify(body) })).account);
            TN.toast('Saved');
            closeModal();
        } else {
            let { account } = await TN.api('/api/prop', { method: 'POST', body: JSON.stringify(body) });
            if (fee > 0) account = (await TN.api(`/api/prop/${account._id}/entries`, { method: 'POST', body: JSON.stringify({ type: 'fee', amount: fee, date: body.startDate || today() }) })).account;
            updated(account);
            TN.toast('Account added');
            closeModal();
        }
    } catch (ex) { showMsg(ex.message || 'Could not save.'); }
    finally { $('accSave').disabled = false; }
});

async function addEntry() {
    const amount = parseFloat($('entryAmount').value);
    if (!(amount > 0)) { showMsg('Enter an amount above 0.'); $('entryAmount').focus(); return; }
    if (!$('entryDate').value) { showMsg('Pick a date.'); $('entryDate').focus(); return; }
    showMsg('');
    try {
        const { account } = await TN.api(`/api/prop/${editingId}/entries`, { method: 'POST', body: JSON.stringify({ type: $('entryType').value, amount, date: $('entryDate').value, note: $('entryNote').value.trim() }) });
        updated(account);
        renderEntries(account);
        $('entryAmount').value = $('entryNote').value = '';
        $('entryAmount').focus();
    } catch (ex) { showMsg(ex.message || 'Could not add that.'); }
}
// Enter in the add row adds the entry instead of saving the details form
document.querySelector('.add-entry').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addEntry(); } });

async function deleteEntry(entryId) {
    if (!confirm('Remove this entry?')) return;
    try {
        const { account } = await TN.api(`/api/prop/${editingId}/entries/${entryId}`, { method: 'DELETE' });
        updated(account);
        renderEntries(account);
    } catch (ex) { showMsg(ex.message || 'Could not remove it.'); }
}

async function deleteAccount() {
    const a = accounts.find((x) => x._id === editingId);
    if (!a || !confirm(`Delete ${a.firm}${a.label ? ` (${a.label})` : ''}${a.entries.length ? ` and its ${a.entries.length} logged entr${a.entries.length === 1 ? 'y' : 'ies'}` : ''}? This can't be undone.`)) return;
    try {
        await TN.api(`/api/prop/${editingId}`, { method: 'DELETE' });
        accounts = accounts.filter((x) => x._id !== editingId);
        closeModal();
        render();
        TN.toast('Account deleted');
    } catch (ex) { showMsg(ex.message || 'Could not delete it.'); }
}

load();
