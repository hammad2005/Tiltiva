/*
 * goals.js — the Goals page (/goals).
 * Goal cards grouped by status; hover a progress bar for its history (milestones) and
 * the pace needed to hit the deadline. The progress dialog suggests a value computed
 * from the journal since the goal started (profit, win rate, green days, trade count).
 * Needs: actions.js, shell.js, ui.js.
 */


const $ = (id) => document.getElementById(id);
const { esc, money } = TN;
const pl = (t) => Number(t.profitLoss) || 0;

let goals = [];
let trades = [];
let editingGoalId = null;
let progressId = null;

const UNIT_OF = { profit: 'dollar', winRate: 'percent', consistency: 'days', drawdown: 'percent', custom: 'trades' };
const TYPE_LABEL = { profit: 'Profit', winRate: 'Win rate', consistency: 'Consistency', drawdown: 'Drawdown', custom: 'Custom' };
const STATUS_TAG = { active: 't-blue', completed: 't-green', paused: 't-gray', failed: 't-red' };

function fmt(v, unit) {
    const n = Number(v) || 0;
    if (unit === 'dollar') return money(n, { sign: false });
    const s = n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return unit === 'percent' ? `${s}%` : unit === 'days' ? `${s} day${n === 1 ? '' : 's'}` : `${s} trade${n === 1 ? '' : 's'}`;
}
const pct = (g) => (g.targetValue > 0 ? (g.currentValue / g.targetValue) * 100 : 0);
const daysUntil = (d) => Math.ceil((new Date(d) - new Date()) / 86400000);

/* ── Load + render ─────────────────────────────────────────────────────── */

async function loadGoals() {
    try {
        goals = (await TN.api('/api/goals')).goals || [];
    } catch (e) {
        $('goalsContainer').innerHTML = `<div class="card empty"><strong>Couldn't load your goals.</strong>${esc(e.message)}</div>`;
        return;
    }
    render();
}

function render() {
    const counts = {};
    goals.forEach((g) => { counts[g.status] = (counts[g.status] || 0) + 1; });
    $('summary').textContent = goals.length
        ? Object.entries(counts).map(([s, n]) => `${n} ${s}`).join(' · ')
        : 'Set a target and track it against your journal.';

    if (!goals.length) {
        $('goalsContainer').innerHTML = `<section class="card empty"><strong>No goals yet.</strong>Profit, win rate, consistency or max drawdown: pick one number to aim at.
            <div style="margin-top:1rem;"><button class="btn" data-click="openCreateModal">New goal<span class="arr" aria-hidden="true">→</span></button></div></section>`;
        return;
    }

    const order = ['active', 'paused', 'completed', 'failed'];
    $('goalsContainer').innerHTML = order.filter((s) => counts[s]).map((s) => `
        <h2 class="group-h">${TN.cap(s)} <span>${counts[s]}</span></h2>
        <div class="goals">${goals.filter((g) => g.status === s).map(card).join('')}</div>`).join('');
}

function card(g) {
    const p = pct(g);
    let deadline = '<span>No deadline</span>';
    if (g.targetDate) {
        const d = daysUntil(g.targetDate);
        const when = TN.date(g.targetDate, { month: 'short', day: 'numeric', year: 'numeric' });
        deadline = g.status !== 'active' ? `<span>Due ${when}</span>`
            : d < 0 ? `<span class="late">${-d} day${d === -1 ? '' : 's'} overdue</span>`
            : `<span>${d === 0 ? 'Due today' : `${d} day${d === 1 ? '' : 's'} left`} · ${when}</span>`;
    }
    const id = attr(g._id);
    return `<article class="card goal${g.status === 'completed' ? ' done' : ''}${g.status === 'paused' || g.status === 'failed' ? ' muted-card' : ''}">
        <div class="goal-top">
            <div><h3>${esc(g.title)}</h3>${g.description ? `<p class="desc">${esc(g.description)}</p>` : ''}</div>
            ${TN.tag(TYPE_LABEL[g.type] || g.type, STATUS_TAG[g.status])}
        </div>
        <div class="goal-num"><span><b>${fmt(g.currentValue, g.unit)}</b> <small>/ ${fmt(g.targetValue, g.unit)}</small></span><span class="pct">${p.toFixed(1)}%</span></div>
        <div class="progress" data-peek="goal" data-id="${id}" tabindex="0" aria-label="${p.toFixed(0)}% complete, hover for history"><i style="width:${Math.max(1, Math.min(100, p)).toFixed(1)}%"></i></div>
        <div class="goal-meta">${deadline}
            <div class="goal-acts">
                ${g.status !== 'active' ? '' : g.autoTrack ? '<span class="auto-note">From your journal</span>' : `<button class="btn-ghost" data-click="openProgress" data-arg="${id}">Update</button>`}
                <button class="btn-ghost" data-click="editGoal" data-arg="${id}">Edit</button>
                <button class="btn-ghost danger" data-click="deleteGoal" data-arg="${id}">Delete</button>
            </div>
        </div>
    </article>`;
}

/* ── Peek: progress history + pace ─────────────────────────────────────── */

TN.peek($('goalsContainer'), (el) => {
    const g = goals.find((x) => x._id === el.dataset.id);
    if (!g) return '';
    const left = g.targetValue - g.currentValue;
    const lines = [`<div class="h">${pct(g).toFixed(1)}% of ${esc(fmt(g.targetValue, g.unit))}${g.type === 'drawdown' ? ' limit' : ''}</div>`];
    if (g.type === 'drawdown') {   // a limit to stay under, not a target to reach
        lines.push(left > 0 ? `<p><span class="k">Room left</span> <span class="m">${esc(fmt(left, g.unit))}</span> before the limit</p>` : '<p class="tl">Limit reached.</p>');
    } else if (left > 0) {
        lines.push(`<p><span class="k">To go</span> <span class="m">${esc(fmt(left, g.unit))}</span></p>`);
        if (g.targetDate && g.status === 'active' && daysUntil(g.targetDate) > 0) {
            const d = daysUntil(g.targetDate);
            lines.push(`<p><span class="k">Pace needed</span> <span class="m">${esc(fmt(left / d, g.unit))}</span> per day for ${d} day${d === 1 ? '' : 's'}</p>`);
        }
    } else lines.push('<p class="tw">Target reached.</p>');
    const ms = (g.milestones || []).slice(-6).reverse();
    lines.push(ms.length
        ? `<p><span class="k">Updates</span>${ms.map((m) => `<br><span class="k">${TN.date(m.date)}</span> <span class="m">${esc(fmt(m.value, g.unit))}</span>`).join('')}</p>`
        : '<p class="k">No progress updates yet.</p>');
    lines.push(`<p class="k">Started ${TN.date(g.startDate || g.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</p>`);
    return lines.join('');
});

/* ── Create / edit ─────────────────────────────────────────────────────── */

// "Update from my journal" only exists for goals the journal can measure
const AUTO_TYPES = ['profit', 'winRate', 'consistency'];
function syncAutoFields() {
    const can = AUTO_TYPES.includes($('goalType').value);
    $('autoField').hidden = !can;
    $('startField').hidden = !(can && $('goalAuto').checked);
}
$('goalType').addEventListener('change', syncAutoFields);
$('goalAuto').addEventListener('change', syncAutoFields);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function openCreateModal() {
    editingGoalId = null;
    $('modalTitle').textContent = 'New goal';
    $('goalForm').reset();
    $('startDate').value = today();
    syncAutoFields();
    $('statusField').hidden = true;
    $('goalMsg').hidden = true;
    $('goalModal').classList.add('open');
    $('goalTitle').focus();
}

function editGoal(id) {
    const g = goals.find((x) => x._id === id);
    if (!g) return;
    editingGoalId = id;
    $('modalTitle').textContent = 'Edit goal';
    $('goalTitle').value = g.title;
    $('goalType').value = g.type;
    $('targetValue').value = g.targetValue;
    $('targetDate').value = g.targetDate ? g.targetDate.split('T')[0] : '';
    $('goalDescription').value = g.description || '';
    $('goalStatus').value = g.status;
    $('goalAuto').checked = !!g.autoTrack;
    $('startDate').value = String(g.startDate || g.createdAt || '').slice(0, 10) || today();
    syncAutoFields();
    $('statusField').hidden = false;
    $('goalMsg').hidden = true;
    $('goalModal').classList.add('open');
    $('goalTitle').focus();
}

function closeModal() { $('goalModal').classList.remove('open'); }

$('goalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('goalTitle').value.trim();
    const target = parseFloat($('targetValue').value);
    const err = !title ? 'Give the goal a title.' : !(target > 0) ? 'Set a target above 0.' : '';
    if (err) { $('goalMsg').textContent = err; $('goalMsg').hidden = false; return; }

    const body = {
        title,
        type: $('goalType').value,
        targetValue: target,
        targetDate: $('targetDate').value || null,
        description: $('goalDescription').value.trim() || null,
        unit: UNIT_OF[$('goalType').value] || 'trades',
        autoTrack: !$('autoField').hidden && $('goalAuto').checked,
    };
    if (body.autoTrack) body.startDate = $('startDate').value || today();
    if (editingGoalId) body.status = $('goalStatus').value;

    $('goalSave').disabled = true;
    try {
        await TN.api(editingGoalId ? `/api/goals/${editingGoalId}` : '/api/goals', { method: editingGoalId ? 'PUT' : 'POST', body: JSON.stringify(body) });
        TN.toast(editingGoalId ? 'Goal updated' : 'Goal created');
        closeModal();
        loadGoals();
    } catch (ex) {
        $('goalMsg').textContent = ex.message || 'Could not save the goal.';
        $('goalMsg').hidden = false;
    } finally { $('goalSave').disabled = false; }
});

/* ── Update progress (with a suggestion from the journal) ──────────────── */

// What the journal says for this goal since it started; null when it can't be derived
function fromJournal(g) {
    // Same window as the server's auto-tracking: start day to deadline day, both included, by calendar day
    const start = TN.dayKey(g.startDate || g.createdAt), end = g.targetDate ? TN.dayKey(g.targetDate) : '9999';
    const ts = trades.filter((t) => TN.dayKey(t.date) >= start && TN.dayKey(t.date) <= end);
    const fromTxt = TN.date(start, { month: 'short', day: 'numeric' });
    if (g.type === 'profit') return { value: +ts.reduce((s, t) => s + TN.realPL(t), 0).toFixed(2), why: `net P&L of ${ts.length} trades since ${fromTxt}${ts.some((t) => t.isEval) ? ', not counting evals' : ''}` };
    if (g.type === 'winRate') {
        if (!ts.length) return null;
        const w = ts.filter((t) => t.result === 'win').length;
        return { value: +((w / ts.length) * 100).toFixed(1), why: `${w} of ${ts.length} trades won since ${fromTxt}` };
    }
    if (g.type === 'consistency') {
        const days = {};
        ts.forEach((t) => { if (t.isEval) return; const k = String(t.date).slice(0, 10); days[k] = (days[k] || 0) + pl(t); });
        const green = Object.values(days).filter((v) => v > 0).length;
        return { value: green, why: `green days out of ${Object.keys(days).length} traded since ${fromTxt}` };
    }
    if (g.type === 'custom') return { value: ts.length, why: `trades logged since ${fromTxt}` };
    return null;   // drawdown in % needs an account size the app doesn't store
}

function openProgress(id) {
    const g = goals.find((x) => x._id === id);
    if (!g) return;
    progressId = id;
    $('progTitle').textContent = g.title;
    $('progNow').innerHTML = `Now <b>${esc(fmt(g.currentValue, g.unit))}</b> of <b>${esc(fmt(g.targetValue, g.unit))}</b>. Reaching the target marks the goal completed.`;
    $('progValue').value = g.currentValue;
    $('progMsg').hidden = true;
    const s = fromJournal(g);
    $('progSuggest').innerHTML = s
        ? `<div class="callout"><span>Journal: <b>${esc(fmt(s.value, g.unit))}</b> <span class="muted">· ${esc(s.why)}</span></span><button type="button" class="btn-ghost" data-click="useSuggestion" data-arg="${s.value}">Use</button></div>`
        : g.type === 'drawdown' ? '<div class="callout"><span class="muted">Drawdown in % depends on your account size, so enter it yourself.</span></div>' : '';
    $('progModal').classList.add('open');
    $('progValue').select();
}
function useSuggestion(v) { $('progValue').value = v; $('progValue').focus(); }
function closeProgress() { $('progModal').classList.remove('open'); progressId = null; }

$('progForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = parseFloat($('progValue').value);
    if (isNaN(v)) { $('progMsg').textContent = 'Enter a number.'; $('progMsg').hidden = false; return; }
    $('progSave').disabled = true;
    try {
        const { goal } = await TN.api(`/api/goals/${progressId}/progress`, { method: 'PATCH', body: JSON.stringify({ currentValue: v }) });
        TN.toast(goal && goal.status === 'completed' ? 'Target reached. Goal completed.' : 'Progress saved');
        closeProgress();
        loadGoals();
    } catch (ex) {
        $('progMsg').textContent = ex.message || 'Could not save progress.';
        $('progMsg').hidden = false;
    } finally { $('progSave').disabled = false; }
});

/* ── Delete ────────────────────────────────────────────────────────────── */

async function deleteGoal(id) {
    const g = goals.find((x) => x._id === id);
    if (!confirm(`Delete “${g ? g.title : 'this goal'}”? Its progress history goes with it.`)) return;
    try {
        await TN.api(`/api/goals/${id}`, { method: 'DELETE' });
        TN.toast('Goal deleted');
        loadGoals();
    } catch (e) { alert(e.message || 'Could not delete the goal.'); }
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

function closeOnBackdrop(scrim, event) { if (event.target === scrim) { closeModal(); closeProgress(); } }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeProgress(); } });

loadGoals();
TN.api('/api/trades').then((d) => { trades = d.trades || []; }).catch(() => {});
