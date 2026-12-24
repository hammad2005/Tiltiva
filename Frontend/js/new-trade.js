/*
 * new-trade.js — the New trade page (/new-trade).
 * Builds the form's pickers, saves via POST /api/trades (psychology fields go under
 * `notes`, which is where the API reads them), and fills the side panel with what the
 * user's own past trades say about the symbol, setup, emotion and mistakes being entered.
 * Setup, session, mistakes and rules broken are TN.picker fields over the user's own lists:
 * no built-in presets, and typing a new name adds it. Needs: actions.js, shell.js, ui.js.
 */


const $ = (id) => document.getElementById(id);
const { esc, money, plClass } = TN;

const BEFORE = ['confident', 'calm', 'disciplined', 'neutral', 'excited', 'anxious', 'fearful', 'greedy', 'impulsive'];
const AFTER = ['satisfied', 'proud', 'relieved', 'neutral', 'disappointed', 'frustrated', 'regretful', 'angry'];

let history = [];
const pick = {};   // the pickers, built once settings + history are in
const mistakes = () => (pick.mistakes ? pick.mistakes.value() : []);
const setup = () => (pick.model ? pick.model.value() : '');
let side = 'long';

/* ── Pickers ───────────────────────────────────────────────────────────── */

function buildPicks(boxId, name, list) {
    $(boxId).innerHTML = list.map((e) =>
        `<label class="pick" data-emotion="${e}"><input type="radio" name="${name}" value="${e}">${TN.emotionTag(e)}</label>`).join('');
    // Click a picked pill again to clear it
    $(boxId).addEventListener('click', (ev) => {
        if (ev.target.tagName !== 'INPUT') return;   // the label's click is re-fired on the input; handle that one only
        const input = ev.target;
        if (input.dataset.was === '1') { input.checked = false; input.dataset.was = ''; updateContext(); return; }
        $(boxId).querySelectorAll('input').forEach((i) => { i.dataset.was = ''; });
        input.dataset.was = '1';
    });
}
buildPicks('emotionBefore', 'emotionBefore', BEFORE);
buildPicks('emotionAfter', 'emotionAfter', AFTER);
const picked = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value || '';

function setSide(value) {
    side = value;
    $('sideSeg').querySelectorAll('button').forEach((b) => {
        const on = b.dataset.arg === value;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on);
    });
}

// Your names first, then ones from past trades, most used first
function used(field) {
    const count = {};
    history.forEach((t) => [].concat(t[field] || []).forEach((v) => { count[v] = (count[v] || 0) + 1; }));
    return Object.keys(count).sort((a, b) => count[b] - count[a]);
}
const uses = (field) => (v) => history.filter((t) => [].concat(t[field] || []).includes(v)).length;
// A rename / delete from a picker's ⋯ changes past trades too: reload them for the side panel
const refresh = () => TN.api('/api/trades').then((d) => { history = d.trades || []; updateContext(); }).catch(() => {});
function buildPickers(settings) {
    pick.model = TN.picker($('model'), { kind: 'setup', label: 'Setup', placeholder: 'Type a setup, e.g. ORB breakout', count: uses('model'), onEdit: refresh,
        options: [...(settings.customModels || []), ...used('model')], onChange: () => { $('model').classList.remove('invalid'); updateContext(); } });
    pick.session = TN.picker($('session'), { kind: 'session', label: 'Session', placeholder: 'e.g. London open', count: uses('session'), onEdit: refresh,
        options: [...(settings.sessions || []), ...used('session')] });
    pick.mistakes = TN.picker($('mistakes'), { kind: 'mistake', label: 'Mistakes', multiple: true, color: 't-red', count: uses('mistakeTag'), onEdit: refresh,
        options: [...used('mistakeTag'), ...(settings.customMistakeTags || [])], onChange: updateContext });
    pick.rules = TN.picker($('rules'), { kind: 'rule', label: 'Rules broken', multiple: true, color: 't-yellow', placeholder: 'None broken', count: uses('brokenRules'), onEdit: refresh,
        options: [...(settings.rules || []), ...used('brokenRules')] });
}

/* ── Live hints ────────────────────────────────────────────────────────── */

function weekday(value) {
    if (!value) return '';
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' });
}

const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function dayHint() {
    const v = $('date').value;
    $('dayHint').textContent = v === today ? `Today · ${weekday(v)}` : weekday(v);
    $('date').classList.remove('invalid');
}
$('date').value = today;
$('date').addEventListener('input', dayHint);
dayHint();
$('confidenceLevel').addEventListener('input', (e) => { $('confidenceValue').textContent = `${e.target.value} / 10`; TN.rangeFill(e.target); });
TN.rangeFill($('confidenceLevel'));
$('calculatedPL').addEventListener('input', () => {
    $('calculatedPL').classList.remove('win', 'loss', 'invalid');
    const c = plClass($('calculatedPL').value);
    if (c) $('calculatedPL').classList.add(c);
    updateContext();
});
$('symbol').addEventListener('input', () => { $('symbol').classList.remove('invalid'); updateContext(); });
document.querySelectorAll('.picks').forEach((box) => box.addEventListener('change', () => updateContext()));

/* ── Side panel: your history for what's on the form ───────────────────── */

function stats(list) {
    const n = list.length;
    const net = list.reduce((s, t) => s + (Number(t.profitLoss) || 0), 0);
    const won = list.filter((t) => t.result === 'win').length;
    return { n, net, won, rate: n ? Math.round((won / n) * 100) : 0, avg: n ? net / n : 0 };
}
const line = (s) => `<span class="num">${s.n}</span> trade${s.n === 1 ? '' : 's'} · <span class="num">${s.rate}%</span> won · <span class="num ${plClass(s.net)}">${money(s.net)}</span> net`;
const all = () => stats(history);

function setRow(id, html, flash) {
    const el = $(id);
    if (el.innerHTML === html) return;
    el.innerHTML = html;
    if (flash) { const row = el.closest('.ctx-row'); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 500); }
}

function emotionHtml(e) {
    if (!e) return '<span class="dim">Hover or pick a feeling.</span>';
    const s = stats(history.filter((t) => t.emotionBefore === e));
    if (!s.n) return `${TN.emotionTag(e)} <span class="dim">No past trades with this feeling yet.</span>`;
    const base = all();
    const worse = s.n >= 2 && s.rate < base.rate - 10;
    return `${TN.emotionTag(e)}<div style="margin-top:0.3rem;">${line(s)}</div>
        <div class="dim" style="margin-top:0.2rem;">Avg <span class="num ${plClass(s.avg)}">${money(s.avg)}</span> vs <span class="num">${money(base.avg)}</span> overall${worse ? ' · <span class="warn">below your usual win rate</span>' : ''}</div>`;
}

let hoverEmotion = '';
function updateContext() {
    const plRaw = $('calculatedPL').value;
    const pl = parseFloat(plRaw);
    setRow('ctxResult', plRaw === '' || isNaN(pl)
        ? '<span class="dim">Enter a P&amp;L to see the result.</span>'
        : `<div class="ctx-big ${plClass(pl)}">${money(pl)}</div>${TN.resultTag(pl > 0 ? 'win' : pl < 0 ? 'loss' : 'breakeven')} <span class="dim">saved from the P&amp;L sign</span>`);

    const sym = $('symbol').value.trim().toUpperCase();
    if (!sym) setRow('ctxSymbol', '<span class="dim">Type a symbol.</span>');
    else {
        const s = stats(history.filter((t) => t.symbol === sym));
        setRow('ctxSymbol', s.n ? `<b>${esc(sym)}</b> · ${line(s)}` : `First <b>${esc(sym)}</b> trade in your journal.`, true);
    }

    const model = setup();
    if (!model) setRow('ctxSetup', '<span class="dim">Choose a setup.</span>');
    else {
        const s = stats(history.filter((t) => t.model === model));
        setRow('ctxSetup', s.n ? `${TN.tag(model)}<div style="margin-top:0.3rem;">${line(s)}</div>` : `${TN.tag(model)} <span class="dim">Not used yet.</span>`, true);
    }

    const e = hoverEmotion || picked('emotionBefore');
    $('ctxEmotionK').textContent = hoverEmotion && hoverEmotion !== picked('emotionBefore') ? 'If you felt…' : 'Emotion before';
    setRow('ctxEmotion', emotionHtml(e), !!e);

    const tags = mistakes();
    setRow('ctxMistakes', tags.length
        ? tags.map((m) => {
            const s = stats(history.filter((t) => (t.mistakeTag || []).includes(m)));
            return `<div style="margin-top:0.2rem;"><span class="tag t-red">${esc(m)}</span> ${s.n
                ? `<span class="dim">before: <span class="num">${s.n}×</span>, <span class="num ${plClass(s.net)}">${money(s.net)}</span></span>`
                : '<span class="dim">first time</span>'}</div>`;
        }).join('')
        : '<span class="dim">None tagged.</span>', tags.length > 0);
}

// Hovering an emotion pill previews what your history says about trading in that state
$('emotionBefore').addEventListener('mouseover', (e) => { const p = e.target.closest('.pick'); if (p && p.dataset.emotion !== hoverEmotion) { hoverEmotion = p.dataset.emotion; updateContext(); } });
$('emotionBefore').addEventListener('mouseleave', () => { hoverEmotion = ''; updateContext(); });

/* ── Plan: R:R and R multiple from the prices ─────────────────────────── */

const price = (id) => parseFloat($(id).value);
const planNow = () => TN.plan({ entry: price('entryPrice'), exit: price('exitPrice'), stop: price('stopLoss'), target: price('takeProfit') });
function renderPlan() {
    const { rr, r } = planNow();
    $('rrHint').textContent = rr ? `${rr} from stop & target${$('riskReward').value.trim() ? '' : ', saved if left blank'}` : '';
    $('rMultiple').textContent = r == null ? '' : `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}R`;
    $('rMultiple').className = `prop-aside ${TN.plClass(r || 0)}`;
}
['entryPrice', 'exitPrice', 'stopLoss', 'takeProfit', 'riskReward'].forEach((id) => $(id).addEventListener('input', renderPlan));

/* ── Save ──────────────────────────────────────────────────────────────── */

function showError(text) { $('alertError').textContent = text; $('alertError').hidden = false; }

$('tradeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('alertError').hidden = true;

    const required = [['symbol', 'symbol'], ['date', 'date'], ['model', 'setup'], ['calculatedPL', 'P&L']];
    const missing = required.filter(([id]) => !(id === 'model' ? setup() : $(id).value.trim()));
    required.forEach(([id]) => $(id).classList.toggle('invalid', missing.some(([m]) => m === id)));
    if (missing.length) {
        showError(`Still needed: ${missing.map(([, n]) => n).join(', ')}.`);
        (missing[0][0] === 'model' ? pick.model?.input : $(missing[0][0]))?.focus();
        return;
    }

    const btn = $('submitBtn');
    btn.disabled = true; btn.textContent = 'Saving…';
    const pl = parseFloat($('calculatedPL').value) || 0;
    const tradeData = {
        symbol:     $('symbol').value.trim().toUpperCase(),
        tradeType:  side,
        date:       $('date').value,
        shares:     parseInt($('shares').value) || null,
        profitLoss: pl,
        status:     pl > 0 ? 'win' : pl < 0 ? 'loss' : 'breakeven',
        strategy:   setup(),
        entryPrice: $('entryPrice').value || null,
        exitPrice:  $('exitPrice').value || null,
        stopLoss:   $('stopLoss').value || null,
        takeProfit: $('takeProfit').value || null,
        marketCondition: $('marketCondition').value || null,
        ...TN.accountBody($('propAccount').value),
        notes: {
            tradingDay:      weekday($('date').value) || null,
            session:         pick.session ? pick.session.value() || null : null,
            riskRewardRatio: $('riskReward').value.trim() || planNow().rr || null,
            confidenceLevel: parseInt($('confidenceLevel').value),
            emotionBefore:   picked('emotionBefore') || null,
            emotionAfter:    picked('emotionAfter') || null,
            mistakeTags:     mistakes(),
            brokenRules:     pick.rules ? pick.rules.value() : [],
            whatWentRight:   $('whatWentRight').value || null,
            whatWentWrong:   $('whatWentWrong').value || null,
        },
    };
    try {
        const { trade } = await TN.api('/api/trades', { method: 'POST', body: JSON.stringify(tradeData) });
        const failed = charts.count() ? await charts.uploadAll(trade._id) : 0;
        TN.toast(failed ? `Trade saved, but ${failed} chart${failed === 1 ? '' : 's'} didn't upload` : 'Trade saved');
        setTimeout(() => { window.location.href = '/trades'; }, 700);
    } catch (err) {
        showError(err.message || 'Could not save the trade. Please try again.');
        btn.disabled = false; btn.textContent = 'Save trade';
    }
});

function goToTrades() { window.location.href = '/trades'; }

/* ── Load settings + history ───────────────────────────────────────────── */

const charts = Charts.mount($('shots'));   // held until the trade is saved

TN.propAccounts($('propAccount'));
// Eval accounts: say up front that this P&L stays out of real money totals
$('propAccount').addEventListener('change', () => { $('evalHint').textContent = TN.isEvalPick($('propAccount')) ? 'kept apart from your real P&L' : ''; });
Promise.all([
    TN.api('/api/settings').then((d) => d.settings || {}).catch(() => ({})),
    TN.api('/api/trades').then((d) => d.trades || []).catch(() => []),
]).then(([settings, trades]) => { history = trades; buildPickers(settings); updateContext(); });
