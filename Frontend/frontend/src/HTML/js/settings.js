/*
 * settings.js — the Settings page (/settings).
 * One section visible at a time, chosen by the URL hash (#profile, #account, …) so
 * sections can be linked. Saves through the /api/auth/* endpoints.
 * Needs: actions.js, shell.js, ui.js.
 */


const $ = (id) => document.getElementById(id);
const SECTIONS = ['profile', 'playbook', 'account', 'preferences', 'subscription', 'danger'];
const CURRENCY = { usd: '$', eur: '€', gbp: '£', jpy: '¥' };

/* ── Sections ──────────────────────────────────────────────────────────── */

function showSection(id) {
    if (!SECTIONS.includes(id)) id = 'profile';
    SECTIONS.forEach((s) => $(s).classList.toggle('active', s === id));
    document.querySelectorAll('#sNav a').forEach((a) => {
        const on = a.dataset.section === id;
        a.classList.toggle('active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
        if (on) a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 16;   // phones: tabs scroll sideways
    });
}
window.addEventListener('hashchange', () => showSection(location.hash.slice(1)));
showSection(location.hash.slice(1));

let msgTimer = {};
function showMsg(id, text, ok) {
    const el = $(id);
    el.textContent = text;
    el.className = `callout ${ok ? 'success' : 'error'}`;
    el.hidden = false;
    clearTimeout(msgTimer[id]);
    msgTimer[id] = setTimeout(() => { el.hidden = true; }, ok ? 3500 : 6000);
}

const initials = (name) => (name || '?').split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || '?';

/* ── Load ──────────────────────────────────────────────────────────────── */

async function loadUser() {
    let user;
    try { ({ user } = await TN.api('/api/auth/me')); } catch (e) { showMsg('profileMsg', `Couldn't load your account: ${e.message}`, false); return; }

    $('profileName').value = user.name || '';
    $('profileEmail').value = user.email || '';
    savedEmail = user.email || '';
    $('profileBio').value = user.bio || '';
    $('profileExperience').value = user.tradingExperience || 'beginner';
    $('profileAvatar').textContent = initials(user.name);
    $('whoName').textContent = user.name || 'Unnamed';
    const since = user.createdAt ? TN.date(user.createdAt, { month: 'long', year: 'numeric' }) : '';
    $('whoSince').textContent = since ? `Journaling since ${since}` : '';

    const p = user.preferences || {};
    $('prefCurrency').value = p.currency || 'usd';
    localStorage.setItem('currency', p.currency || 'usd');
    updateCurrencyPreview();


    const row = (k, v) => `<dt>${k}</dt><dd>${TN.esc(v)}</dd>`;
    $('accountInfo').innerHTML =
        row('Email', user.email || '—') +
        row('Member since', user.createdAt ? TN.date(user.createdAt, { month: 'long', day: 'numeric', year: 'numeric' }) : '—') +
        row('Last login', user.lastLogin ? TN.date(user.lastLogin, { month: 'long', day: 'numeric', year: 'numeric' }) : '—') +
        row('Experience', TN.cap(user.tradingExperience || 'beginner'));
}

// Show real counts in the delete warning, so the cost is concrete
Promise.all([TN.api('/api/trades'), TN.api('/api/goals')]).then(([t, g]) => {
    const nt = (t.trades || []).length, ng = (g.goals || []).length;
    const items = $('deleteList').children;
    items[0].textContent = `All ${nt} trade${nt === 1 ? '' : 's'}, their journal notes and chart images`;
    items[1].textContent = `${ng} goal${ng === 1 ? '' : 's'} and their progress`;
}).catch(() => {});

/* ── Profile ───────────────────────────────────────────────────────────── */

// Changing the email needs the current password (the server checks it)
let savedEmail = '';
$('profileEmail').addEventListener('input', () => { $('emailPwRow').hidden = $('profileEmail').value.trim().toLowerCase() === savedEmail; });

async function saveProfile() {
    const body = {
        name: $('profileName').value.trim(),
        email: $('profileEmail').value.trim(),
        tradingExperience: $('profileExperience').value,
        bio: $('profileBio').value.trim(),
    };
    if (!body.name) { showMsg('profileMsg', 'Name can’t be empty.', false); $('profileName').focus(); return; }
    if (!/^\S+@\S+\.\S+$/.test(body.email)) { showMsg('profileMsg', 'Enter a valid email address.', false); $('profileEmail').focus(); return; }
    if (!$('emailPwRow').hidden) {
        body.currentPassword = $('profilePassword').value;
        if (!body.currentPassword) { showMsg('profileMsg', 'Enter your current password to change your email.', false); $('profilePassword').focus(); return; }
    }
    try {
        const res = await TN.api('/api/auth/profile', { method: 'PUT', body: JSON.stringify(body) });
        savedEmail = (res.user && res.user.email) || body.email.toLowerCase();
        $('profileEmail').value = savedEmail;
        $('profilePassword').value = ''; $('emailPwRow').hidden = true;
        $('profileAvatar').textContent = initials(body.name);
        $('whoName').textContent = body.name;
        document.querySelectorAll('.side-name').forEach((el) => { el.textContent = body.name; });
        document.querySelectorAll('.side-user .avatar').forEach((el) => { el.textContent = initials(body.name).charAt(0); });
        showMsg('profileMsg', 'Profile saved.', true);
    } catch (e) { showMsg('profileMsg', e.message || 'Could not save.', false); }
}

/* ── Password ──────────────────────────────────────────────────────────── */

$('newPassword').addEventListener('input', () => {
    const n = $('newPassword').value.length;
    $('pwHint').textContent = n === 0 ? '\u00a0' : n < 8 ? `${8 - n} more character${8 - n === 1 ? '' : 's'}` : 'Long enough';
    $('pwHint').style.color = n && n < 8 ? 'var(--loss)' : n ? 'var(--win)' : '';
});
$('confirmPassword').addEventListener('input', () => {
    const c = $('confirmPassword').value;
    $('matchHint').textContent = !c ? '\u00a0' : c === $('newPassword').value ? 'Matches' : 'Doesn’t match yet';
    $('matchHint').style.color = !c ? '' : c === $('newPassword').value ? 'var(--win)' : 'var(--loss)';
});

async function savePassword() {
    const current = $('currentPassword').value, newPw = $('newPassword').value, confirm = $('confirmPassword').value;
    if (!current || !newPw) { showMsg('passwordMsg', 'Fill in all three fields.', false); return; }
    if (newPw.length < 8) { showMsg('passwordMsg', 'New password needs at least 8 characters.', false); return; }
    if (newPw !== confirm) { showMsg('passwordMsg', 'The new passwords don’t match.', false); return; }
    try {
        const res = await TN.api('/api/auth/password', { method: 'PUT', body: JSON.stringify({ currentPassword: current, newPassword: newPw }) });
        if (res.token) localStorage.setItem('token', res.token);   // other devices are logged out; this one stays in
        ['currentPassword', 'newPassword', 'confirmPassword'].forEach((id) => { $(id).value = ''; });
        $('pwHint').textContent = $('matchHint').textContent = '\u00a0';
        showMsg('passwordMsg', 'Password updated.', true);
    } catch (e) { showMsg('passwordMsg', e.message || 'Could not update the password.', false); }
}

// A new recovery code (the old one stops working); shown once, here
async function newRecoveryCode() {
    const password = $('rcPassword').value;
    if (!password) { showMsg('rcMsg', 'Enter your current password.', false); return; }
    try {
        const res = await TN.api('/api/auth/recovery-code', { method: 'POST', body: JSON.stringify({ password }) });
        $('rcPassword').value = '';
        $('rcMsg').hidden = true;
        const note = document.createElement('p');
        note.className = 'note';
        note.textContent = 'Save it now: it won\u2019t be shown again.';
        $('rcOut').replaceChildren(recoveryCodeBox(res.recoveryCode), note);
    } catch (e) { showMsg('rcMsg', e.message || 'Could not make a new code.', false); }
}

/* ── Preferences ─────────────────────────────────────────────────────────── */

// Dark mode saves on its own (shell.js setTheme), separate from the Save preferences button
const syncDark = () => { $('prefDark').checked = document.documentElement.dataset.theme === 'dark'; };
$('prefDark').addEventListener('change', () => setTheme($('prefDark').checked));
document.addEventListener('themechange', syncDark);
syncDark();

function updateCurrencyPreview() { $('currencyPreview').textContent = `+${CURRENCY[$('prefCurrency').value] || '$'}1,234.50`; }
$('prefCurrency').addEventListener('change', updateCurrencyPreview);

async function savePreferences() {
    const body = { currency: $('prefCurrency').value };
    try {
        await TN.api('/api/auth/preferences', { method: 'PUT', body: JSON.stringify(body) });
        localStorage.setItem('currency', body.currency);   // every page reads the symbol from here
        showMsg('prefsMsg', 'Saved. Other pages use the new currency next time they load.', true);
    } catch (e) { showMsg('prefsMsg', e.message || 'Could not save.', false); }
}

/* ── Playbook: setups, sessions, mistake tags, rules ─────────────────────────────── */

// kind → where the names live in settings, and how a trade carries them
const PB = {
    setup:   { list: 'customModels',      names: (t) => (t.model ? [t.model] : []),  noun: ['trade', 'trades'],  show: (n) => TN.tag(n) },
    mistake: { list: 'customMistakeTags', names: (t) => t.mistakeTag || [],           noun: ['trade', 'trades'],  show: (n) => `<span class="tag t-red">${TN.esc(n)}</span>` },
    rule:    { list: 'rules',             names: (t) => t.brokenRules || [],          noun: ['break', 'breaks'],  show: (n) => `<span class="tag t-yellow">${TN.esc(n)}</span>` },
    session: { list: 'sessions',          names: (t) => (t.session ? [t.session] : []), noun: ['trade', 'trades'], show: (n) => TN.tag(n) },   // same colour as on the trade form
};
let pbCounts = {};

async function loadPlaybook() {
    try {
        const [{ settings }, { trades }, { accounts = [] }] = await Promise.all([TN.api('/api/settings'), TN.api('/api/trades'), TN.api('/api/prop').catch(() => ({}))]);
        renderAccounts(accounts, trades);
        for (const [kind, k] of Object.entries(PB)) {
            const counts = {};
            (settings[k.list] || []).forEach((n) => { counts[n] = 0; });
            trades.forEach((t) => k.names(t).forEach((n) => { counts[n] = (counts[n] || 0) + 1; }));   // imported names show up too
            pbCounts[kind] = counts;
            const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
            $(`pbN-${kind}`).textContent = names.length || '';
            $(`pb-${kind}`).innerHTML = names.length ? names.map((n) => `
                <div class="pb-row" data-name="${attr(n)}">
                    <span class="pb-name">${k.show(n)}</span>
                    <span class="pb-count">${counts[n]} ${k.noun[counts[n] === 1 ? 0 : 1]}</span>
                    <span class="pb-acts"><button type="button" class="btn-ghost" data-act="rename">Rename</button><button type="button" class="btn-ghost danger" data-act="delete">Delete</button></span>
                </div>`).join('') : `<div class="pb-empty">None yet.</div>`;
        }
    } catch (e) { showMsg('pbMsg', `Couldn't load your playbook: ${e.message}`, false); }
}

async function pbCall(method, body, done) {
    try {
        const qs = method === 'DELETE' ? `?${new URLSearchParams(body)}` : '';
        const res = await TN.api(`/api/settings/items${qs}`, { method, ...(method === 'DELETE' ? {} : { body: JSON.stringify(body) }) });
        await loadPlaybook();
        if (done) TN.toast(done(res));
    } catch (e) { TN.toast(e.message || 'Could not save.'); }   // a toast, so it shows wherever you are on the page
}

document.querySelectorAll('.pb-add[data-kind]').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = form.querySelector('input'), name = input.value.trim();
    if (!name) { input.focus(); return; }
    input.value = '';
    pbCall('POST', { kind: form.dataset.kind, name });
}));

document.querySelectorAll('.pb-list[data-kind]').forEach((list) => list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const kind = list.dataset.kind, row = btn.closest('.pb-row'), name = row.dataset.name;
    const n = pbCounts[kind][name] || 0, noun = PB[kind].noun[n === 1 ? 0 : 1];
    if (btn.dataset.act === 'delete') {
        const what = kind === 'rule' ? `${n} recorded ${noun} will be cleared` : `${n} ${noun} will lose this label`;
        if (!confirm(`Delete "${name}"?${n ? ` ${what}.` : ''}`)) return;
        pbCall('DELETE', { kind, name }, () => `Deleted "${name}".`);
        return;
    }
    // Rename in place: Enter saves, Escape cancels
    row.querySelector('.pb-name').innerHTML = `<input type="text" maxlength="80" value="${attr(name)}" aria-label="New name for ${attr(name)}">`;
    const input = row.querySelector('input');
    input.focus(); input.select();
    const cancel = () => loadPlaybook();
    input.addEventListener('blur', cancel);
    input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { input.removeEventListener('blur', cancel); cancel(); }
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const to = input.value.trim();
        input.removeEventListener('blur', cancel);
        if (!to || to === name) { cancel(); return; }
        if (to in pbCounts[kind] && !confirm(`"${to}" already exists. Merge "${name}" into it?`)) { cancel(); return; }
        pbCall('PUT', { kind, from: name, to }, (res) => `Renamed to "${to}"${res.trades ? ` on ${res.trades} trade${res.trades === 1 ? '' : 's'}` : ''}.`);
    });
}));

/* ── Playbook: prop accounts (the trade form's Account choices) ────────── */

let pbAccounts = [];
function renderAccounts(accounts, trades) {
    pbAccounts = accounts.map((a) => ({ ...a, n: trades.filter((t) => t.propAccount === a._id).length }));
    $('pbN-account').textContent = accounts.length || '';
    $('pb-account').innerHTML = pbAccounts.length ? pbAccounts.map((a) => {
        const ev = a.stage === 'evaluation';
        return `<div class="pb-row" data-id="${attr(a._id)}">
            <span class="pb-name"><span class="tag ${ev ? 't-yellow' : 't-green'}">${TN.esc(TN.accountName(a))}</span><span class="pb-note">${ev ? 'eval' : 'funded'}${a.status !== 'active' ? ` · ${TN.esc(a.status)}` : ''}</span></span>
            <span class="pb-count">${a.n} trade${a.n === 1 ? '' : 's'}</span>
            <span class="pb-acts"><button type="button" class="btn-ghost" data-act="stage">${ev ? 'Mark funded' : 'Back to eval'}</button><button type="button" class="btn-ghost danger" data-act="delete">Delete</button></span>
        </div>`;
    }).join('') : '<div class="pb-empty">None yet. Trades can still be marked Eval without an account.</div>';
}

async function accCall(path, opts, done) {
    try { await TN.api(path, opts); await loadPlaybook(); TN.toast(done); }
    catch (e) { TN.toast(e.message || 'Could not save.'); }
}

$('accAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const firm = $('accFirm').value.trim();
    if (!firm) { $('accFirm').focus(); return; }
    const body = { firm, size: parseFloat($('accSize').value) || null, stage: $('accStage').value, startDate: new Date().toISOString().slice(0, 10) };
    $('accFirm').value = ''; $('accSize').value = '';
    accCall('/api/prop', { method: 'POST', body: JSON.stringify(body) }, `Added ${firm}. Pick it on a trade's Account row.`);
});

$('pb-account').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const a = pbAccounts.find((x) => x._id === btn.closest('.pb-row').dataset.id);
    if (!a) return;
    const name = TN.accountName(a);
    if (btn.dataset.act === 'stage') {
        // Trades already logged keep their eval flag; only trades linked from now on take the new stage
        const stage = a.stage === 'evaluation' ? 'funded' : 'evaluation';
        accCall(`/api/prop/${a._id}`, { method: 'PUT', body: JSON.stringify({ stage }) }, `${name} is now ${stage === 'funded' ? 'funded' : 'an eval'}.${a.n && stage === 'funded' ? ' Its eval trades stay out of your real P&L.' : ''}`);
        return;
    }
    const entries = (a.entries || []).length;
    const lines = [
        entries && `• The ${entries} fee${entries === 1 ? ' or payout you logged for it is' : 's and payouts you logged for it are'} deleted too.`,
        a.n && `• Your ${a.n} trade${a.n === 1 ? ' on it stays' : 's on it stay'} in your journal, just not linked to any account.`,
        a.n && a.stage === 'evaluation' && `• ${a.n === 1 ? 'It stays' : 'They stay'} out of your real P&L, because ${a.n === 1 ? 'it was' : 'they were'} eval trades.`,
    ].filter(Boolean);
    if (!confirm(`Delete ${name}?${lines.length ? `\n\n${lines.join('\n')}` : ''}`)) return;
    accCall(`/api/prop/${a._id}`, { method: 'DELETE' }, `Deleted ${name}.`);
});

/* ── Delete account ────────────────────────────────────────────────────── */

$('deleteConfirmInput').addEventListener('input', () => { $('deleteBtn').disabled = $('deleteConfirmInput').value.trim() !== 'DELETE'; });

async function deleteAccount() {
    if ($('deleteConfirmInput').value.trim() !== 'DELETE') { showMsg('deleteMsg', 'Type DELETE to confirm.', false); return; }
    const password = $('deletePassword').value;
    if (!password) { showMsg('deleteMsg', 'Enter your password to confirm.', false); $('deletePassword').focus(); return; }
    const btn = $('deleteBtn');
    btn.disabled = true; btn.textContent = 'Deleting…';
    try {
        await TN.api('/api/auth/account', { method: 'DELETE', body: JSON.stringify({ password }) });
        localStorage.clear();
        window.location.href = '/login';
    } catch (e) {
        showMsg('deleteMsg', e.message || 'Could not delete the account.', false);
        btn.disabled = false; btn.textContent = 'Delete my account';
    }
}

loadUser();
loadPlaybook();
