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
  const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');   // keeps hyphens: "Pre-market" is the user's own name
  // Trade dates (and goal / prop dates) are calendar days stored as UTC midnight: show and compare
  // them in UTC, or anyone west of London sees every trade a day early
  const date = (d, opts = { month: 'short', day: 'numeric' }) => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
  const dayKey = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);   // 'YYYY-MM-DD'
  const localDay = (daysAgo = 0) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };   // the user's own calendar day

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


  // Fill a <select> with "Eval" (no account set up) and the user's prop accounts, each coloured by stage.
  // Eval P&L is practice money, kept apart from real totals (trade.isEval). Value: '' | 'eval' | account id.
  const accountName = (a) => [a.firm, a.label, a.size ? money(a.size, { sign: false }).replace(/\.00$/, '') : ''].filter(Boolean).join(' · ');
  async function propAccounts(select, selected) {
    const { accounts = [] } = await api('/api/prop').catch(() => ({}));
    select.innerHTML = '<option value="">None</option><option value="eval" data-tag="t-yellow" data-eval="1" data-note="no prop account">Eval</option>' + accounts.map((a) => {
      const ev = a.stage === 'evaluation';
      return `<option value="${esc(a._id)}" data-eval="${ev ? 1 : ''}" data-tag="${ev ? 't-yellow' : 't-green'}" data-note="${ev ? 'eval' : 'funded'}${a.status && a.status !== 'active' ? ` · ${esc(a.status)}` : ''}">${esc(accountName(a))}</option>`;
    }).join('');
    select.dataset.more = '/prop';
    select.dataset.moreLabel = accounts.length ? 'Manage prop accounts' : 'Add a prop account';
    select.value = selected || '';
    return accounts;
  }
  // A range input's filled part, drawn by CSS from --fill
  const rangeFill = (r) => r.style.setProperty('--fill', `${((r.value - r.min) / (r.max - r.min)) * 100}%`);
  const isEvalPick = (select) => !!select.selectedOptions[0]?.dataset.eval;
  // What a trade's account field holds, and what to send back
  const accountValue = (t) => t.propAccount || (t.isEval ? 'eval' : '');
  const accountBody = (v) => ({ propAccount: v && v !== 'eval' ? v : null, isEval: v === 'eval' });

  // Eval trades (trade.isEval) are practice money: money totals add realPL, and evalNote shows
  // the eval P&L beside them. Win rate, setups, emotions and the simulator still use every trade.
  const realPL = (t) => (t.isEval ? 0 : Number(t.profitLoss) || 0);
  function evalNote(list, before = ' · ') {
    const ev = list.filter((t) => t.isEval);
    if (!ev.length) return '';
    const v = ev.reduce((s, t) => s + (Number(t.profitLoss) || 0), 0);
    return `${before}<span class="eval-note" title="${ev.length} trade${ev.length === 1 ? '' : 's'} on evaluation accounts: practice money, not counted in P&L">${money(v)} on evals</span>`;
  }

  /*
   * picker(el, opts): a Notion-style select for the user's own lists (setup, session, mistakes,
   * rules broken). Chips show what's picked; typing filters; Enter or a click picks the highlighted
   * option, or creates a new name, saved to the user's list (POST /api/settings/items). Each option's
   * ⋯ renames or deletes it here and on every trade (PUT / DELETE /api/settings/items), so the
   * playbook is managed where it's used. Backspace in the empty box removes the last chip.
   *   opts: { kind, options, value, multiple, placeholder, color ('hash' = the name's own colour),
   *           label, count(name) = trades using it, onChange, onEdit (after a rename / delete) }
   *   returns { value(), set(v), input }
   */
  function picker(el, { kind, options = [], value, multiple = false, placeholder = 'Empty', color = 'hash', label = '', count, onChange = () => {}, onEdit = () => {} }) {
    let opts = [...new Set(options.filter(Boolean))];
    let picked = [].concat(value || []).filter(Boolean);
    let active = 0, shown = [], editing = null;
    const id = `pk-${kind}-${Math.random().toString(36).slice(2, 7)}`;
    const max = kind === 'session' ? 40 : 80;
    el.classList.add('picker');
    el.innerHTML = `<div class="pk-box"><span class="pk-chips"></span><input type="text" class="pk-input" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}" aria-label="${esc(label)}" maxlength="${max}"></div><ul class="pk-menu" id="${id}" role="listbox" hidden></ul>`;
    const box = el.querySelector('.pk-box'), chips = el.querySelector('.pk-chips'), input = el.querySelector('input'), menu = el.querySelector('.pk-menu');
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const cls = (v) => (color === 'hash' ? hashTag(v) : color);
    const uses = (v) => (count ? count(v) : 0);
    const plural = (n) => `${n} trade${n === 1 ? '' : 's'}`;

    function paint() {
      chips.innerHTML = picked.map((v, i) => `<span class="tag ${cls(v)} chip">${esc(v)}<button type="button" tabindex="-1" data-i="${i}" aria-label="Remove ${esc(v)}">×</button></span>`).join('');
      input.placeholder = picked.length ? (multiple ? 'Add another' : '') : placeholder;
      el.classList.toggle('has-value', picked.length > 0);
    }
    function open() {
      if (editing != null) {   // rename / delete one option
        const n = uses(editing);
        menu.innerHTML = `<li class="pk-edit" role="presentation"><input type="text" class="pk-rename" value="${esc(editing)}" maxlength="${max}" aria-label="Rename ${esc(editing)}">
          <div class="pk-edit-row"><span>${n ? `On ${plural(n)}` : 'Not used yet'}</span><button type="button" class="pk-del">Delete</button></div>
          <div class="pk-hint">Enter renames it everywhere · Esc goes back</div></li>`;
        menu.hidden = false;
        return;
      }
      const q = input.value.trim();
      // Picked options stay listed (ticked) so they can be renamed too; clicking one in a multi-select removes it
      shown = opts.filter((o) => !q || o.toLowerCase().includes(q.toLowerCase())).slice(0, 50).map((o) => ({ v: o }));
      if (q && !opts.some((o) => same(o, q))) shown.push({ v: q, create: true });
      active = Math.min(active, Math.max(0, shown.length - 1));
      menu.innerHTML = shown.length ? shown.map((o, i) => {
        const n = o.create ? 0 : uses(o.v);
        return `<li role="option" id="${id}-${i}" data-i="${i}" class="${i === active ? 'on' : ''}" aria-selected="${i === active}">${o.create ? '<span class="pk-new">Create</span>' : ''}<span class="tag ${cls(o.v)}">${esc(o.v)}</span>${picked.includes(o.v) ? '<span class="pk-tick" aria-label="picked">✓</span>' : ''}${n ? `<small class="pk-n" title="${plural(n)}">${n}</small>` : ''}${o.create ? '' : `<button type="button" class="pk-more" tabindex="-1" data-edit="${i}" title="Rename or delete" aria-label="Rename or delete ${esc(o.v)}">⋯</button>`}</li>`;
      }).join('') : `<li class="pk-empty">Type a name to add it</li>`;
      menu.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      if (shown.length) input.setAttribute('aria-activedescendant', `${id}-${active}`); else input.removeAttribute('aria-activedescendant');
    }
    function close() { editing = null; menu.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    function move(i) {
      active = i;
      menu.querySelectorAll('li[data-i]').forEach((li) => { const on = +li.dataset.i === i; li.classList.toggle('on', on); li.setAttribute('aria-selected', on); });
      input.setAttribute('aria-activedescendant', `${id}-${i}`);
      menu.querySelector('li.on')?.scrollIntoView({ block: 'nearest' });
    }
    function choose(o) {
      if (!o) return;
      const v = (opts.find((x) => same(x, o.v)) || o.v).trim();
      if (!v) return;
      picked = !multiple ? [v] : picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v];
      if (!opts.includes(v)) {
        opts.push(v);
        api('/api/settings/items', { method: 'POST', body: JSON.stringify({ kind, name: v }) }).catch((e) => toast(`Couldn't save “${v}” to your list: ${e.message}`));
      }
      input.value = ''; active = 0;
      paint(); onChange();
      if (multiple) open(); else close();
    }
    function edit(v) {
      editing = v; open();
      const r = menu.querySelector('.pk-rename');
      r.focus(); r.select();
    }
    function back() { editing = null; input.focus(); open(); }
    function edited(from, to, msg) {
      opts = [...new Set(opts.map((o) => (o === from ? to : o)).filter(Boolean))];
      picked = [...new Set(picked.map((o) => (o === from ? to : o)).filter(Boolean))];
      toast(msg); paint(); onEdit(); onChange(); back();
    }
    async function rename(from, raw) {
      const to = raw.trim();
      if (!to || to === from) return back();
      const clash = opts.find((o) => o !== from && same(o, to));
      if (clash && !confirm(`“${clash}” is already in your list. Merge “${from}” into it?`)) return;
      try {
        const r = await api('/api/settings/items', { method: 'PUT', body: JSON.stringify({ kind, from, to: clash || to }) });
        edited(from, clash || to, `Renamed${r.trades ? ` on ${plural(r.trades)}` : ''}`);
      } catch (e) { toast(e.message); }
    }
    async function remove(name) {
      const n = uses(name);
      if (!confirm(`Delete “${name}” from your list?${n ? ` It comes off ${plural(n)}.` : ''}`)) return;
      try {
        await api(`/api/settings/items?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`, { method: 'DELETE' });
        edited(name, null, `Deleted “${name}”`);
      } catch (e) { toast(e.message); }
    }

    // The menu closes once focus leaves the whole picker (the rename box is inside it)
    const leave = () => setTimeout(() => { if (!el.contains(document.activeElement)) close(); }, 120);
    input.addEventListener('focus', () => { if (editing == null) open(); });
    input.addEventListener('click', () => { if (menu.hidden) open(); });
    input.addEventListener('input', () => { active = 0; editing = null; open(); });
    input.addEventListener('blur', leave);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (menu.hidden) return open();
        if (shown.length) move((active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();   // never submits the form
        if (!menu.hidden && shown.length) choose(shown[active]);
      } else if (e.key === 'Escape') {
        if (!menu.hidden) { e.stopPropagation(); close(); }
      } else if (e.key === 'Backspace' && !input.value && picked.length) {
        picked.pop(); paint(); onChange(); open();
      }
    });
    menu.addEventListener('mousedown', (e) => {
      if (e.target.closest('.pk-edit')) return;   // the rename box and Delete take focus
      e.preventDefault();                         // anything else: the input keeps focus
      const more = e.target.closest('.pk-more');
      if (more) return edit(shown[+more.dataset.edit].v);
      const li = e.target.closest('li[data-i]');
      if (li) choose(shown[+li.dataset.i]);
    });
    menu.addEventListener('mousemove', (e) => { const li = e.target.closest('li[data-i]'); if (li && +li.dataset.i !== active) move(+li.dataset.i); });
    menu.addEventListener('keydown', (e) => {
      if (!e.target.classList.contains('pk-rename')) return;
      if (e.key === 'Enter') { e.preventDefault(); rename(editing, e.target.value); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); }
    });
    menu.addEventListener('click', (e) => { if (e.target.closest('.pk-del')) remove(editing); });
    menu.addEventListener('focusout', leave);
    chips.addEventListener('click', (e) => {
      const x = e.target.closest('button[data-i]');
      if (!x) return;
      picked.splice(+x.dataset.i, 1); paint(); onChange(); input.focus();
    });
    box.addEventListener('mousedown', (e) => { if (e.target === box || e.target === chips) { e.preventDefault(); input.focus(); } });
    paint();
    return {
      value: () => (multiple ? [...picked] : picked[0] || ''),
      set(v) { picked = [].concat(v || []).filter(Boolean); picked.forEach((x) => { if (!opts.includes(x)) opts.push(x); }); paint(); },
      input,
    };
  }

  /*
   * select(sel): a quiet dropdown drawn over a native <select>, which stays the source of truth,
   * so page code keeps reading .value, setting it, and listening for 'change'. An option's
   * data-tag shows it as a coloured tag and data-note adds a faint note; the select's data-more
   * (+ data-more-label) puts a link at the foot of the menu. Every .app select is upgraded on
   * load; data-native keeps one plain.
   */
  const VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  function select(sel) {
    if (sel.dataset.upgraded) return;
    sel.dataset.upgraded = '1';
    const id = `sel-${sel.id || Math.random().toString(36).slice(2, 7)}`;
    const wrap = document.createElement('div');
    wrap.className = 'sel';
    wrap.innerHTML = `<button type="button" class="sel-btn" id="${id}" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}-menu"></button><ul class="pk-menu sel-menu" id="${id}-menu" role="listbox" hidden></ul>`;
    sel.before(wrap);
    wrap.append(sel);
    sel.hidden = true;
    sel.tabIndex = -1;
    const btn = wrap.firstChild, menu = btn.nextSibling;
    if (sel.hasAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
    if (sel.id) document.querySelectorAll(`label[for="${sel.id}"]`).forEach((l) => { l.htmlFor = id; });
    let active = 0;

    const face = (o) => (o.dataset.tag ? `<span class="tag ${o.dataset.tag}">${esc(o.textContent)}</span>` : `<span class="${o.value === '' ? 'sel-empty' : ''}">${esc(o.textContent)}</span>`);
    function paint() {
      const o = sel.selectedOptions[0];
      btn.innerHTML = o ? face(o) : '<span class="sel-empty">Empty</span>';
      btn.disabled = sel.disabled;
    }
    function render() {
      menu.innerHTML = [...sel.options].map((o, i) => `<li role="option" id="${id}-${i}" data-i="${i}" class="${i === active ? 'on' : ''}" aria-selected="${o.selected}">${face(o)}${o.dataset.note ? `<small class="sel-note">${esc(o.dataset.note)}</small>` : ''}${o.selected ? '<span class="sel-check" aria-hidden="true">✓</span>' : ''}</li>`).join('')
        + (sel.dataset.more ? `<li class="sel-more" role="presentation"><a href="${esc(sel.dataset.more)}" target="_blank" rel="noopener">${esc(sel.dataset.moreLabel || 'Manage')} ↗</a></li>` : '');
    }
    function place() {   // fixed, so a modal or a scrolling card never clips it
      const r = btn.getBoundingClientRect();
      menu.style.minWidth = `${Math.max(r.width, 180)}px`;
      menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
      const below = innerHeight - r.bottom;
      menu.style.top = `${below < menu.offsetHeight + 12 && r.top > below ? r.top - menu.offsetHeight - 4 : r.bottom + 4}px`;
    }
    function move(i) {
      const n = sel.options.length;
      if (!n) return;
      active = (i + n) % n;
      menu.querySelectorAll('li[data-i]').forEach((li) => li.classList.toggle('on', +li.dataset.i === active));
      btn.setAttribute('aria-activedescendant', `${id}-${active}`);
      menu.querySelector('li.on')?.scrollIntoView({ block: 'nearest' });
    }
    function open() {
      active = Math.max(0, sel.selectedIndex);
      render();
      menu.hidden = false;
      place();
      btn.setAttribute('aria-expanded', 'true');
      move(active);
    }
    function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.removeAttribute('aria-activedescendant'); }
    function choose(i) {
      const o = sel.options[i];
      close();
      if (!o || o.selected) return;
      VALUE.set.call(sel, o.value);
      paint();
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }

    btn.addEventListener('click', () => (menu.hidden ? open() : close()));
    btn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== btn) close(); }, 120));
    btn.addEventListener('keydown', (e) => {
      const k = e.key, isOpen = !menu.hidden;
      if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); if (!isOpen) open(); else move(active + (k === 'ArrowDown' ? 1 : -1)); }
      else if (k === 'Enter' || k === ' ') { e.preventDefault(); if (isOpen) choose(active); else open(); }
      else if (k === 'Escape' && isOpen) { e.stopPropagation(); close(); }   // not the modal's Escape too
      else if (k === 'Tab') close();
      else if ((k === 'Home' || k === 'End') && isOpen) { e.preventDefault(); move(k === 'Home' ? 0 : sel.options.length - 1); }
      else if (k.length === 1 && k !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {   // jump by first letter, like a native select
        const n = sel.options.length, from = isOpen ? active : sel.selectedIndex;
        for (let j = 1; j <= n; j++) {
          const i = (from + j) % n;
          if (sel.options[i].textContent.trim().toLowerCase().startsWith(k.toLowerCase())) { if (isOpen) move(i); else choose(i); break; }
        }
      }
    });
    menu.addEventListener('mousedown', (e) => {
      if (e.target.closest('a')) return;
      e.preventDefault();   // the button keeps focus
      const li = e.target.closest('li[data-i]');
      if (li) choose(+li.dataset.i);
    });
    menu.addEventListener('mousemove', (e) => { const li = e.target.closest('li[data-i]'); if (li && +li.dataset.i !== active) move(+li.dataset.i); });
    window.addEventListener('scroll', (e) => { if (!menu.hidden && !menu.contains(e.target)) place(); }, { capture: true, passive: true });   // the menu follows its button
    window.addEventListener('resize', () => { if (!menu.hidden) close(); });

    // Setting .value or replacing the options from page code repaints the button
    Object.defineProperty(sel, 'value', { configurable: true, get() { return VALUE.get.call(this); }, set(v) { VALUE.set.call(this, v); paint(); } });
    new MutationObserver(paint).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
    paint();
  }
  document.querySelectorAll('.app select:not([data-native])').forEach(select);

  return { dayKey, localDay, rangeFill, accountName, propAccounts, isEvalPick, accountValue, accountBody, select, realPL, evalNote, picker, sym, esc, money, plClass, cap, date, tag, sideTag, resultTag, emotionTag, hashTag, api, toast, peek, plan };
})();
