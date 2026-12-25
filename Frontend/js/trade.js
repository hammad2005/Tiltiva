/*
 * trade.js — one trade as a page (/trade/:id).
 * Loads the journal once (for older/newer and context), fills the editable properties,
 * shows a save bar when anything changes (PUT /api/trades/:id, psychology fields under
 * `notes` as the API expects), and fills the "In context" panel.
 * Keys: J older, K newer, Ctrl/Cmd+S save. Needs: actions.js, shell.js, ui.js.
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;
const pl = (t) => Number(t.profitLoss) || 0;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const tradeId = decodeURIComponent(location.pathname.split('/')[2] || '');

let all = [];          // oldest → newest
let trade = null;
let idx = -1;
let settings = {};     // the user's lists: setups, sessions, mistakes, rules
const pick = {};       // TN.picker fields, built on first load
const pv = (k) => (pick[k] ? pick[k].value() : (k === 'mistakes' || k === 'rules' ? [] : ''));
let charts = null;     // charts.js, mounted once the trade is found; uploads go straight to the server
let confSet = false;   // confidence is optional, but a range input always has a value
let snapshot = '';

/* ── Load ──────────────────────────────────────────────────────────────── */

async function load() {
    let trades;
    try {
        const [t, s] = await Promise.all([TN.api('/api/trades'), TN.api('/api/settings').catch(() => ({})), TN.propAccounts($('propAccount'))]);
        trades = t.trades || [];
        settings = s.settings || {};
    }
    catch (e) { $('loadState').innerHTML = `<strong>Couldn't load the trade.</strong>${esc(e.message)}`; return; }
    // API is newest first; reverse + stable sort keeps same-day trades oldest first
    all = [...trades].reverse().sort((a, b) => new Date(a.date) - new Date(b.date));
    idx = all.findIndex((t) => t._id === tradeId);
    if (idx < 0) {
        $('loadState').innerHTML = '<strong>Trade not found.</strong>It may have been deleted. <a href="/trades">Back to the journal</a>';
        return;
    }
    trade = all[idx];
    if (!pick.model) buildPickers();
    $('loadState').hidden = true;
    $('tradeForm').hidden = false;
    fill();
    renderStatic();
    if (!charts) charts = Charts.mount($('shots'), { tradeId });
}

// Pickers over your own lists, then names from past trades (most used first)
function buildPickers() {
    const used = (field) => {
        const count = {};
        all.forEach((t) => [].concat(t[field] || []).forEach((v) => { count[v] = (count[v] || 0) + 1; }));
        return Object.keys(count).sort((a, b) => count[b] - count[a]);
    };
    const changed = () => { renderLive(); checkDirty(); };
    const uses = (field) => (v) => all.filter((t) => [].concat(t[field] || []).includes(v)).length;
    pick.model = TN.picker($('model'), { kind: 'setup', label: 'Setup', count: uses('model'), options: [...(settings.customModels || []), ...used('model')], onChange: changed });
    pick.session = TN.picker($('session'), { kind: 'session', label: 'Session', count: uses('session'), options: [...(settings.sessions || []), ...used('session')], onChange: changed });
    pick.mistakes = TN.picker($('mistakes'), { kind: 'mistake', label: 'Mistakes', multiple: true, color: 't-red', count: uses('mistakeTag'), options: [...used('mistakeTag'), ...(settings.customMistakeTags || [])], onChange: changed });
    pick.rules = TN.picker($('rules'), { kind: 'rule', label: 'Rules broken', multiple: true, color: 't-yellow', placeholder: 'None broken', count: uses('brokenRules'), options: [...(settings.rules || []), ...used('brokenRules')], onChange: changed });
}

function fill() {
    const t = trade;
    $('symbol').value = t.symbol || '';
    $('date').value = t.date ? String(t.date).slice(0, 10) : '';
    $('direction').value = t.direction || 'long';
    pick.model.set(t.model || '');
    $('shares').value = t.shares ?? '';
    $('profitLoss').value = t.profitLoss == null ? '' : Math.round(t.profitLoss * 100) / 100;   // hide float noise like -91.65000000000089
    $('result').value = t.result || 'breakeven';
    pick.session.set(t.session || '');
    $('riskReward').value = t.riskRewardRatio || '';
    for (const f of ['entryPrice', 'exitPrice', 'stopLoss', 'takeProfit']) $(f).value = t[f] ?? '';
    $('marketCondition').value = t.marketCondition || '';
    $('propAccount').value = TN.accountValue(t);
    confSet = t.confidenceLevel != null;
    $('confidenceLevel').value = t.confidenceLevel ?? 5;
    $('emotionBefore').value = t.emotionBefore || '';
    $('emotionAfter').value = t.emotionAfter || '';
    $('whatWentRight').value = t.whatWentRight || '';
    $('whatWentWrong').value = t.whatWentWrongI || '';
    pick.mistakes.set(Array.isArray(t.mistakeTag) ? t.mistakeTag : []);
    pick.rules.set(t.brokenRules || []);
    renderLive();
    snapshot = state();
    checkDirty();
}

/* ── Things that change as you edit ────────────────────────────────────── */

function weekday(v) { if (!v) return ''; const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }

function renderLive() {
    const v = parseFloat($('profitLoss').value) || 0;
    $('bigPL').textContent = money(v);
    $('bigPL').className = `big-pl ${plClass(v)}`;
    $('profitLoss').classList.remove('win', 'loss');
    if (plClass(v)) $('profitLoss').classList.add(plClass(v));
    const cond = $('marketCondition').selectedOptions[0];
    // Same rule as the server: keeping the link keeps the trade's eval flag, a new link takes the account's stage
    const acc = $('propAccount').value;
    const evalPick = TN.isEvalPick($('propAccount')) || (trade.isEval && !!trade.propAccount && acc === trade.propAccount);
    $('evalHint').textContent = evalPick ? 'kept apart from your real P&L' : '';
    $('headTags').innerHTML = `${TN.sideTag($('direction').value)} ${pv('model') ? TN.tag(pv('model')) : ''} ${cond?.value ? TN.tag(cond.value, cond.dataset.tag) : ''} ${evalPick ? TN.tag('Eval', 't-yellow') : ''} <span>${esc(weekday($('date').value))}</span>`;
    const price = (id) => parseFloat($(id).value);
    const { rr, r } = TN.plan({ entry: price('entryPrice'), exit: price('exitPrice'), stop: price('stopLoss'), target: price('takeProfit') });
    $('rrHint').textContent = rr && rr !== $('riskReward').value.trim() ? `stop & target say ${rr}` : '';
    $('rMultiple').textContent = r == null ? '' : `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}R`;
    $('rMultiple').className = `prop-aside ${plClass(r || 0)}`;
    $('dayHint').textContent = weekday($('date').value).split(',')[0];
    $('confidenceValue').textContent = confSet ? `${$('confidenceLevel').value} / 10` : 'Empty';
    TN.rangeFill($('confidenceLevel'));
    $('confidenceLevel').classList.toggle('unset', !confSet);
    $('clearConf').hidden = !confSet;
    const sym = $('symbol').value.trim().toUpperCase() || 'Trade';
    $('crumbSym').textContent = sym;
    document.title = `${sym} · ${$('date').value} - Tiltiva`;
}

function clearConfidence() { confSet = false; renderLive(); checkDirty(); }
$('confidenceLevel').addEventListener('input', () => { confSet = true; });

/* ── Dirty tracking ────────────────────────────────────────────────────── */

const FIELDS = ['symbol', 'date', 'direction', 'shares', 'profitLoss', 'result', 'riskReward', 'entryPrice', 'exitPrice', 'stopLoss', 'takeProfit', 'marketCondition', 'propAccount', 'confidenceLevel', 'emotionBefore', 'emotionAfter', 'whatWentRight', 'whatWentWrong'];
const state = () => JSON.stringify([FIELDS.map((f) => $(f).value), confSet, pv('model'), pv('session'), pv('mistakes'), pv('rules')]);
const dirty = () => trade && state() !== snapshot;
function checkDirty() { $('savebar').hidden = !dirty(); }

$('tradeForm').addEventListener('input', () => { renderLive(); checkDirty(); });
$('tradeForm').addEventListener('change', () => { renderLive(); checkDirty(); });
window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

function discardChanges() { fill(); $('saveMsg').hidden = true; }

/* ── Save / delete ─────────────────────────────────────────────────────── */

$('tradeForm').addEventListener('submit', (e) => { e.preventDefault(); save(); });

async function save() {
    if (!dirty()) return;
    const symbol = $('symbol').value.trim();
    if (!symbol) { showError('Symbol can’t be empty.'); $('symbol').focus(); return; }
    if ($('profitLoss').value === '') { showError('P&L can’t be empty.'); $('profitLoss').focus(); return; }
    const body = {
        symbol,
        date: $('date').value,
        direction: $('direction').value,
        strategy: pv('model'),
        shares: $('shares').value || null,
        profitLoss: parseFloat($('profitLoss').value) || 0,
        result: $('result').value,
        entryPrice: $('entryPrice').value,     // '' clears the stored price
        exitPrice: $('exitPrice').value,
        stopLoss: $('stopLoss').value,
        takeProfit: $('takeProfit').value,
        marketCondition: $('marketCondition').value,
        ...TN.accountBody($('propAccount').value),
        notes: {
            session: pv('session') || null,
            riskRewardRatio: $('riskReward').value.trim() || null,
            confidenceLevel: confSet ? parseInt($('confidenceLevel').value) : null,
            emotionBefore: $('emotionBefore').value || null,
            emotionAfter: $('emotionAfter').value || null,
            mistakeTags: pv('mistakes'),
            brokenRules: pv('rules'),
            whatWentRight: $('whatWentRight').value || null,
            whatWentWrong: $('whatWentWrong').value || null,
        },
    };
    $('saveBtn').disabled = true; $('saveBtn').textContent = 'Saving…';
    try {
        await TN.api(`/api/trades/${trade._id}`, { method: 'PUT', body: JSON.stringify(body) });
        $('saveMsg').hidden = true;
        snapshot = state();   // so the reload below doesn't trip the unsaved-changes guard
        TN.toast('Saved');
        await load();
    } catch (e) { showError(e.message || 'Could not save.'); }
    finally { $('saveBtn').disabled = false; $('saveBtn').textContent = 'Save'; }
}
function showError(text) { $('saveMsg').textContent = text; $('saveMsg').hidden = false; }

async function deleteTrade() {
    if (!confirm(`Delete ${trade.symbol} on ${TN.date(trade.date)} (${money(pl(trade))})? This cannot be undone.`)) return;
    try {
        await TN.api(`/api/trades/${trade._id}`, { method: 'DELETE' });
        snapshot = state();
        const next = all[idx + 1] || all[idx - 1];
        TN.toast('Trade deleted');
        setTimeout(() => { window.location.href = next ? `/trade/${next._id}` : '/trades'; }, 500);
    } catch (e) { alert(e.message || 'Could not delete the trade.'); }
}

/* ── Static parts: pager, context, meta ────────────────────────────────── */

const m = (v) => `<span class="num ${plClass(v)}">${money(v)}</span>`;
function stats(list) {
    const net = sum(list.map(pl)), won = list.filter((t) => t.result === 'win').length;
    return `<span class="num">${list.length}</span> trade${list.length === 1 ? '' : 's'} · <span class="num">${Math.round((won / list.length) * 100)}%</span> won · ${m(net)} net`;
}
const link = (t, label) => `<a href="/trade/${attr(t._id)}"><span>${label}</span>${m(pl(t))}</a>`;

function renderStatic() {
    const older = all[idx - 1], newer = all[idx + 1];
    for (const [el, t] of [[$('olderBtn'), older], [$('newerBtn'), newer]]) {
        el.href = t ? `/trade/${t._id}` : '#';
        el.setAttribute('aria-disabled', t ? 'false' : 'true');
        el.title = t ? `${t.symbol} · ${TN.date(t.date)} · ${money(pl(t))}` : '';
    }

    const before = sum(all.slice(0, idx).map(TN.realPL)), after = before + TN.realPL(trade);   // real money; eval trades add nothing
    $('ctxNth').textContent = `trade ${idx + 1} of ${all.length}`;
    $('ctxRunning').innerHTML = trade.isEval
        ? `${m(before)} <span class="eval-note">· eval trade, not counted</span>`
        : `<span class="num">${money(before)} ${pl(trade) >= 0 ? '+' : '−'} ${money(Math.abs(pl(trade)), { sign: false })} =</span> ${m(after)}`;

    const day = String(trade.date).slice(0, 10);
    const sameDay = all.filter((t) => String(t.date).slice(0, 10) === day && t._id !== trade._id);
    $('ctxDayK').textContent = `Same day · ${TN.date(day + 'T12:00:00Z', { weekday: 'short', month: 'short', day: 'numeric' })}`;
    $('ctxDay').innerHTML = sameDay.length
        ? `<div class="ctx-list">${sameDay.map((t) => link(t, esc(t.symbol))).join('')}</div><div class="dim" style="margin-top:0.3rem">Day total ${m(sum([trade, ...sameDay].map(TN.realPL)))}${TN.evalNote([trade, ...sameDay])}</div>`
        : '<span class="dim">The only trade that day.</span>';

    const bySym = all.filter((t) => t.symbol === trade.symbol);
    $('ctxSymbol').innerHTML = `<b>${esc(trade.symbol)}</b> · ${stats(bySym)}`;
    const bySetup = trade.model ? all.filter((t) => t.model === trade.model) : [];
    $('ctxSetup').innerHTML = trade.model ? `${TN.tag(trade.model)}<div style="margin-top:0.3rem">${stats(bySetup)}</div>` : '<span class="dim">No setup set.</span>';
    const byEmo = trade.emotionBefore ? all.filter((t) => t.emotionBefore === trade.emotionBefore) : [];
    $('ctxEmotion').innerHTML = trade.emotionBefore ? `${TN.emotionTag(trade.emotionBefore)}<div style="margin-top:0.3rem">${stats(byEmo)}</div>` : '<span class="dim">Not recorded.</span>';

    const tags = trade.mistakeTag || [];
    $('ctxMistakes').innerHTML = tags.length
        ? tags.map((tg) => { const ts = all.filter((t) => (t.mistakeTag || []).includes(tg)); return `<div style="margin-top:0.2rem"><span class="tag t-red">${esc(tg)}</span> <span class="dim"><span class="num">${ts.length}×</span>, ${m(sum(ts.map(pl)))}</span></div>`; }).join('')
        : '<span class="dim">None tagged on this trade.</span>';

    $('metaLine').textContent = trade.createdAt ? `Logged ${new Date(trade.createdAt).toLocaleString()}${trade.updatedAt && trade.updatedAt !== trade.createdAt ? ` · edited ${new Date(trade.updatedAt).toLocaleString()}` : ''}` : '';
}

/* ── Keys ──────────────────────────────────────────────────────────────── */

document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
    if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const go = (el) => { if (el.getAttribute('aria-disabled') !== 'true') window.location.href = el.href; };
    if (e.key === 'j' || e.key === 'J') go($('olderBtn'));
    if (e.key === 'k' || e.key === 'K') go($('newerBtn'));
});

load();
