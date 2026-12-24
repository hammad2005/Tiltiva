/*
 * ui.js — small helpers shared by the redesigned app pages (load after shell.js).
 * Everything hangs off one global, TN, so page scripts keep their own names free.
 */
window.TN = (function () {
  const CURRENCY = { usd: '$', eur: '€', gbp: '£', jpy: '¥' };
  const sym = CURRENCY[localStorage.getItem('currency') || 'usd'] || '$';

  // Escape user text before it goes into innerHTML
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // +$1,234.50 / −$80.00 (true minus sign, mono-friendly)
  function money(n, { sign = true } = {}) {
    const v = Number(n) || 0;
    const body = sym + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!sign) return (v < 0 ? '−' : '') + body;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + body;
  }
  const plClass = (n) => (Number(n) > 0 ? 'win' : Number(n) < 0 ? 'loss' : '');
  const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).replace(/-/g, ' ') : '');
  const date = (d, opts = { month: 'short', day: 'numeric' }) => new Date(d).toLocaleDateString('en-US', opts);

  // Notion tag colours: fixed meaning for side/result/emotion, stable hash for free-text names
  const EMOTION = {
    calm: 't-gray', neutral: 't-gray', confident: 't-blue', disciplined: 't-green',
    excited: 't-purple', anxious: 't-yellow', fearful: 't-yellow', greedy: 't-red', impulsive: 't-red',
    satisfied: 't-green', proud: 't-green', relieved: 't-blue', disappointed: 't-yellow',
    frustrated: 't-yellow', regretful: 't-red', angry: 't-red',
  };
  const PALETTE = ['t-blue', 't-purple', 't-yellow', 't-green', 't-gray', 't-red'];
  function hashTag(name) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  function tag(text, cls) {
    if (!text) return '<span class="muted">—</span>';
    return `<span class="tag ${cls || hashTag(text)}">${esc(cap(text))}</span>`;
  }
  // Side is plain text with an arrow: colour is kept for money, setups and feelings
  const sideTag = (d) => (d ? `<span class="side"><i aria-hidden="true">${d === 'short' ? '↓' : '↑'}</i>${esc(cap(d))}</span>` : '<span class="muted">—</span>');
  const resultTag = (r) => tag(r, r === 'win' ? 't-green' : r === 'loss' ? 't-red' : 't-gray');
  const emotionTag = (e) => tag(e, EMOTION[e]);

  // fetch with the auth header; returns parsed JSON or throws
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) },
    });
    if (res.status === 401) { localStorage.removeItem('token'); window.location.replace('/login'); throw new Error('Session expired'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
    return data;
  }

  let toastTimer;
  function toast(message) {
    let el = document.querySelector('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // Floating "peek" tooltip for [data-peek] elements inside `container`. One fixed element,
  // so it is never clipped by scrolling tables. render(el) returns HTML (escape user text!) or ''.
  function peek(container, render) {
    let tip = document.querySelector('.peek');
    if (!tip) { tip = document.createElement('div'); tip.className = 'peek'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
    let current = null;
    const hide = () => { if (current) { current = null; tip.classList.remove('show'); } };
    const show = (el) => {
      const html = render(el);
      if (!html) return hide();
      current = el;
      tip.innerHTML = html;
      tip.classList.add('show');
      const r = el.getBoundingClientRect(), p = tip.getBoundingClientRect();
      tip.style.left = Math.min(Math.max(8, r.left), window.innerWidth - p.width - 8) + 'px';
      tip.style.top = (r.bottom + 6 + p.height < window.innerHeight ? r.bottom + 6 : r.top - p.height - 6) + 'px';
    };
    container.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-peek]'); if (el && el !== current) show(el); });
    container.addEventListener('mouseout', (e) => { if (current && !current.contains(e.relatedTarget)) hide(); });
    container.addEventListener('focusin', (e) => { const el = e.target.closest('[data-peek]'); if (el) show(el); });
    container.addEventListener('focusout', hide);
    container.addEventListener('scroll', hide, true);
    window.addEventListener('scroll', hide, { passive: true });
    // A re-render can remove the hovered element without any mouseout
    new MutationObserver(() => { if (current && !current.isConnected) hide(); }).observe(container, { childList: true, subtree: true });
    return { hide };
  }

  // Trade plan maths from price inputs (NaN = blank). The R formula needs no side:
  // a short's stop sits above entry, so both signs flip together.
  function plan({ entry, exit, stop, target }) {
    const risk = entry - stop;
    const ok = (...v) => v.every(Number.isFinite) && risk !== 0;
    return {
      rr: ok(entry, stop, target) ? `1:${(Math.abs(target - entry) / Math.abs(risk)).toFixed(1)}` : '',
      r: ok(entry, exit, stop) ? (exit - entry) / risk : null,
    };
  }

  // The "Rules broken" picker on the trade forms. Rules the trade broke that were since
  // deleted from Settings still show, so saving never drops them silently.
  function renderRules(list, hint, rules, broken) {
    const all = [...rules, ...broken.filter((r) => !rules.includes(r))];
    list.innerHTML = all.map((r) => `<label class="rule-pick"><input type="checkbox" value="${esc(r)}"${broken.includes(r) ? ' checked' : ''}><span>${esc(r)}</span></label>`).join('');
    const update = () => {
      const n = list.querySelectorAll('input:checked').length;
      hint.innerHTML = !all.length ? 'No rules yet. <a href="/settings#playbook">Write the rules you trade by</a>.'
        : n ? `${n} broken` : 'All followed. Click any this trade broke.';
    };
    list.onchange = update;
    update();
  }
  const brokenRules = (list) => [...list.querySelectorAll('input:checked')].map((i) => i.value);

  // Fill a <select> with the user's prop accounts (for linking a trade); its .prop row stays hidden when there are none
  async function propAccounts(select, selected) {
    const { accounts = [] } = await api('/api/prop').catch(() => ({}));
    select.innerHTML = '<option value="">None</option>' + accounts.map((a) =>
      `<option value="${esc(a._id)}">${esc([a.firm, a.label, a.size ? money(a.size, { sign: false }).replace(/\.00$/, '') : ''].filter(Boolean).join(' · '))}</option>`).join('');
    select.value = selected || '';
    const row = select.closest('.prop');
    if (row) row.hidden = !accounts.length;
  }

  return { propAccounts, sym, esc, money, plClass, cap, date, tag, sideTag, resultTag, emotionTag, hashTag, api, toast, peek, plan, renderRules, brokenRules };
})();
