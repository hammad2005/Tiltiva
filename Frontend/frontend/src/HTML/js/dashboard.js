/*
 * dashboard.js — fetches every trade once and computes the whole page from it:
 * stat strip (tooltips show the maths), equity curve, last 7 days, P&L by emotion,
 * recent trades and active goals. External file: Helmet's CSP blocks inline scripts.
 */
const { esc, money, plClass, date, sideTag, emotionTag, tag, api } = TN;

const $ = (id) => document.getElementById(id);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const pl = (t) => Number(t.profitLoss) || 0;
const fmtN = (n) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ── Header ──
const now = new Date();
$('today').textContent = now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
const partOfDay = now.getHours() < 12 ? 'Good morning' : now.getHours() < 18 ? 'Good afternoon' : 'Good evening';

async function loadGreeting() {
  try {
    const { user } = await api('/api/auth/me');
    $('greeting').textContent = `${partOfDay}, ${user.name.split(' ')[0]}.`;
  } catch { $('greeting').textContent = `${partOfDay}.`; }
}

// ── Stat strip ──
function renderStats(trades) {
  const pls = trades.map(TN.realPL);   // money counts real trades; eval P&L is shown apart
  const realN = trades.filter((t) => !t.isEval).length;
  const net = sum(pls);
  const won = sum(pls.filter((v) => v > 0));
  const lost = Math.abs(sum(pls.filter((v) => v < 0)));
  const wins = trades.filter((t) => t.result === 'win').length;
  const losses = trades.filter((t) => t.result === 'loss').length;
  const winRate = trades.length ? (wins / trades.length) * 100 : 0;
  const pf = lost > 0 ? won / lost : null;
  const avg = realN ? net / realN : 0;
  const first = trades[trades.length - 1], last = trades[0];

  const stat = (label, value, cls, sub, tip) => `
    <div class="stat">
      <div class="stat-label"><span class="has-tip" tabindex="0">${label}<span class="tip" role="tooltip">${tip}</span></span></div>
      <div class="stat-value ${cls}">${value}</div>
      <div class="stat-sub">${sub}</div>
    </div>`;
  $('stats').innerHTML =
    stat('Net P&amp;L', money(net), plClass(net), TN.evalNote(trades, '') || `${wins} won · ${losses} lost${trades.length - wins - losses ? ` · ${trades.length - wins - losses} even` : ''}`,
      `Everything you made minus everything you lost${realN < trades.length ? ', not counting eval accounts' : ''}.<code><span class="tw">${fmtN(won)} won</span> − <span class="tl">${fmtN(lost)} lost</span></code>`) +
    stat('Win rate', `${winRate.toFixed(1)}%`, '', `${wins} of ${trades.length} trades`,
      `Trades marked as wins, out of all trades.<code>${wins} ÷ ${trades.length} = ${winRate.toFixed(1)}%</code>`) +
    stat('Profit factor', pf === null ? '—' : pf.toFixed(2), '', pf === null ? 'no losing trades yet' : pf >= 1 ? 'making more than losing' : 'losing more than making',
      `What you make for every 1.00 you lose. Above 1 means the trading pays.<code>${pf === null ? 'needs at least one loss' : `${fmtN(won)} ÷ ${fmtN(lost)} = ${pf.toFixed(2)}`}</code>`) +
    stat('Avg per trade', money(avg), plClass(avg), 'net ÷ trades',
      `What an average trade is worth to you${realN < trades.length ? ', eval trades left out' : ''}.<code>${money(net)} ÷ ${realN} = ${money(avg)}</code>`) +
    stat('Trades', trades.length, '', `since ${date(first.date, { month: 'short', day: 'numeric', year: 'numeric' })}`,
      `Logged from ${date(first.date, { month: 'short', day: 'numeric', year: 'numeric' })} to ${date(last.date, { month: 'short', day: 'numeric', year: 'numeric' })}.`);
}

// ── Equity curve ──
function renderEquity(trades) {
  const box = $('equity');
  const chrono = [...trades].reverse();
  let run = 0;
  const pts = [{ v: 0 }, ...chrono.map((t) => ({ v: (run += TN.realPL(t)), t }))];   // eval trades leave the curve flat
  const vals = pts.map((p) => p.v);
  const min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  const span = max - min || 1;
  const W = 1000, H = 220, n = pts.length - 1 || 1;
  const x = (i) => (i / n) * W;
  const y = (v) => H - ((v - min) / span) * (H - 16) - 8;
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const finalUp = run >= 0;

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Equity curve from 0 to ${money(run)} over ${chrono.length} trades">
      <defs><linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${finalUp ? '#6aa77f' : '#e08b7c'}" stop-opacity="0.18"/><stop offset="1" stop-color="${finalUp ? '#6aa77f' : '#e08b7c'}" stop-opacity="0"/>
      </linearGradient></defs>
      <line class="eq-zero" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>
      <polygon class="eq-area" fill="url(#eqFill)" points="0,${y(0)} ${line} ${W},${y(0)}"/>
      <polyline class="eq-line" points="${line}"/>
    </svg>
    <i class="eq-cross"></i><i class="eq-dot"></i><span class="eq-label"></span>`;
  $('eqNote').textContent = `${chrono.length} trades · ${money(run)}`;
  $('eqAxis').innerHTML = `<span>${date(chrono[0].date, { month: 'short', day: 'numeric', year: 'numeric' })}</span><span>${date(chrono[chrono.length - 1].date, { month: 'short', day: 'numeric', year: 'numeric' })}</span>`;

  // Follow the pointer: snap to the nearest trade and show date · symbol · P&L → running total
  const dot = box.querySelector('.eq-dot'), label = box.querySelector('.eq-label'), cross = box.querySelector('.eq-cross');
  box.addEventListener('pointermove', (e) => {
    const r = box.getBoundingClientRect();
    const i = Math.max(1, Math.min(n, Math.round(((e.clientX - r.left) / r.width) * n)));
    const p = pts[i];
    if (!p || !p.t) return;
    const px = (x(i) / W) * r.width, py = (y(p.v) / H) * r.height;
    dot.style.left = cross.style.left = px + 'px';
    dot.style.top = py + 'px';
    label.innerHTML = `${esc(date(p.t.date))} · ${esc(p.t.symbol)} · <span class="${pl(p.t) >= 0 ? 'tw' : 'tl'}">${money(pl(p.t))}</span>${p.t.isEval ? ' eval, not counted' : ''} → ${money(p.v)}`;
    label.style.left = Math.min(Math.max(px, 110), r.width - 110) + 'px';
    box.classList.add('hovering');
  });
  box.addEventListener('pointerleave', () => box.classList.remove('hovering'));
}

// ── Last 7 days ──
function renderWeek(trades) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = d.toDateString();
    const list = trades.filter((t) => new Date(t.date).toDateString() === key);
    days.push({ d, list, net: sum(list.map(TN.realPL)) });
  }
  const peak = Math.max(1, ...days.map((x) => Math.abs(x.net)));
  $('week').innerHTML = days.map(({ d, list, net }) => {
    const h = list.length ? Math.max(4, (Math.abs(net) / peak) * 100) : 0;
    const bar = (side) => (list.length && (side === 'pos' ? net >= 0 : net < 0)) ? `<b class="${net >= 0 ? 'pos' : 'neg'}" style="height:${h}%"></b>` : '';
    const tip = list.length
      ? `${d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' })}<code><span class="${net >= 0 ? 'tw' : 'tl'}">${money(net)}</span> · ${list.length} trade${list.length > 1 ? 's' : ''}</code>`
      : `${d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' })}<code>no trades</code>`;
    return `<div class="day" tabindex="0"><span>${bar('pos') || (list.length ? '' : '<b class="none"></b>')}</span><span>${bar('neg')}</span><span class="tip" role="tooltip">${tip}</span></div>`;
  }).join('');
  $('weekLabels').innerHTML = days.map(({ d }) => `<span>${d.toLocaleDateString('en-US', { weekday: 'narrow' })}</span>`).join('');
  const wk = days.flatMap((x) => x.list);
  const wkNet = sum(wk.map(TN.realPL));
  const wkWins = wk.filter((t) => t.result === 'win').length;
  $('weekRange').textContent = `${date(days[0].d)} – ${date(days[6].d)}`;
  $('weekSum').innerHTML = `<span>Net <b class="${plClass(wkNet)}">${money(wkNet)}</b></span><span>Trades <b>${wk.length}</b></span><span>Win rate <b>${wk.length ? Math.round((wkWins / wk.length) * 100) + '%' : '—'}</b></span>`;
}

// ── By emotion before ──
function renderEmotions(trades) {
  const groups = {};
  trades.filter((t) => t.emotionBefore).forEach((t) => { (groups[t.emotionBefore] ||= []).push(t); });
  const rows = Object.entries(groups).map(([e, list]) => ({ e, list, net: sum(list.map(pl)) })).sort((a, b) => b.net - a.net);
  if (!rows.length) {
    $('emotions').innerHTML = `<p class="note">Fill in <em>Emotion before</em> when you log trades and this shows which state of mind pays you.</p>`;
    return;
  }
  const peak = Math.max(...rows.map((r) => Math.abs(r.net))) || 1;
  $('emotions').innerHTML = rows.map(({ e, list, net }) => {
    const w = (Math.abs(net) / peak) * 100;
    const wins = list.filter((t) => t.result === 'win').length;
    return `<div class="emo-row" tabindex="0">
      <span>${emotionTag(e)}</span>
      <span class="emo-bar" aria-hidden="true"><span>${net < 0 ? `<b class="neg" style="width:${w}%"></b>` : ''}</span><span>${net >= 0 ? `<b class="pos" style="width:${w}%"></b>` : ''}</span></span>
      <span class="num ${plClass(net)}">${money(net)}</span>
      <span class="emo-detail">${list.length} trade${list.length > 1 ? 's' : ''} · ${Math.round((wins / list.length) * 100)}% won · avg ${money(net / list.length)}</span>
    </div>`;
  }).join('');
}

// ── Recent trades ──
function renderRecent(trades) {
  $('recent').innerHTML = `
    <table class="db">
      <thead><tr><th>Date</th><th>Symbol</th><th>Side</th><th>Setup</th><th>Emotion</th><th class="num">P&amp;L</th></tr></thead>
      <tbody>${trades.slice(0, 6).map((t) => `
        <tr data-href="/trade/${attr(t._id)}">
          <td class="muted">${esc(date(t.date))}</td>
          <td class="sym"><a href="/trade/${attr(t._id)}">${esc(t.symbol)}</a></td>
          <td>${sideTag(t.direction)}</td>
          <td>${tag(t.model)}</td>
          <td>${emotionTag(t.emotionBefore)}</td>
          <td class="num ${plClass(pl(t))}">${money(pl(t))}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

// Rows open their trade page (the symbol is the real link, for keyboard and middle-click)
$('recent').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a')) window.location.href = row.dataset.href;
});

// ── What mistakes cost ──
function renderMistakes(trades) {
  const tagged = trades.filter((t) => (t.mistakeTag || []).length);
  if (!tagged.length) {
    $('mistakes').innerHTML = `<p class="note">Tag mistakes when you log a trade (for example <em>Moved stop</em>) and this shows what each one costs you.</p>`;
    return;
  }
  const clean = trades.filter((t) => !(t.mistakeTag || []).length);
  const side = (label, list) => {
    const net = sum(list.map(pl));
    return `<div><small>${label}</small><b class="${plClass(net)}">${money(net)}</b><span>${list.length} trade${list.length === 1 ? '' : 's'}${list.length ? ` · avg ${money(net / list.length)}` : ''}</span></div>`;
  };
  const groups = {};
  tagged.forEach((t) => t.mistakeTag.forEach((m) => { (groups[m] ||= []).push(t); }));
  const rows = Object.entries(groups).map(([m, list]) => ({ m, list, net: sum(list.map(pl)) })).sort((a, b) => a.net - b.net);
  const peak = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  $('mistakes').innerHTML = `<div class="mk-split">${side('With a mistake tagged', tagged)}${side('Clean trades', clean)}</div>` +
    rows.map(({ m, list, net }) => {
      const won = list.filter((t) => t.result === 'win').length;
      return `<details class="mk">
        <summary><span class="tag t-red">${esc(m)}</span><span class="cnt">${list.length}×</span><span class="bar" aria-hidden="true"><i class="${net >= 0 ? 'pos' : ''}" style="width:${Math.max(3, (Math.abs(net) / peak) * 100)}%"></i></span><span class="num ${plClass(net)}">${money(net)}</span></summary>
        <div class="mk-list"><p>${won} of ${list.length} still won · avg ${money(net / list.length)} per trade</p>
          ${list.map((t) => `<a href="/trade/${attr(t._id)}"><span>${esc(date(t.date))}</span><span>${esc(t.symbol)}</span><span class="${plClass(pl(t))}">${money(pl(t))}</span></a>`).join('')}
        </div>
      </details>`;
    }).join('');
}

// ── Goals ──
async function loadGoals() {
  try {
    const { goals } = await api('/api/goals');
    const active = goals.filter((g) => g.status === 'active').slice(0, 4);
    if (!active.length) {
      $('goals').innerHTML = `<p class="note">No active goals. <a href="/goals">Set one</a> and track it against your real numbers.</p>`;
      return;
    }
    const unit = (g, v) => (g.unit === 'dollar' ? money(v, { sign: false }) : g.unit === 'percent' ? `${v}%` : `${v} ${esc(g.unit)}`);
    $('goals').innerHTML = active.map((g) => {
      const pct = Math.max(0, Math.min(100, g.targetValue ? (g.currentValue / g.targetValue) * 100 : 0));
      return `<div class="goal">
        <div class="goal-top"><span>${esc(g.title)}</span><span class="num">${unit(g, g.currentValue)} / ${unit(g, g.targetValue)}</span></div>
        <div class="progress${pct >= 100 ? ' win' : ''}" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(g.title)}"><i style="width:${pct}%"></i></div>
      </div>`;
    }).join('');
  } catch {
    $('goals').innerHTML = `<p class="note">Couldn't load goals.</p>`;
  }
}

// ── Load ──
async function loadTrades() {
  try {
    const { trades } = await api('/api/trades');   // newest first
    if (!trades.length) {
      $('summary').textContent = 'Nothing logged yet.';
      $('onboard').hidden = false;
      return;
    }
    const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const wk = trades.filter((t) => new Date(t.date) >= weekAgo);
    $('summary').innerHTML = wk.length
      ? `${wk.length} trade${wk.length > 1 ? 's' : ''} in the last 7 days, <span class="${plClass(sum(wk.map(TN.realPL)))}">${money(sum(wk.map(TN.realPL)))}</span>${wk.some((t) => t.isEval) ? `${TN.evalNote(wk, ' (')})` : ''}.`
      : `No trades in the last 7 days. Last one was ${esc(date(trades[0].date, { month: 'long', day: 'numeric' }))}.`;
    $('content').hidden = false;
    renderStats(trades);
    renderEquity(trades);
    renderWeek(trades);
    renderEmotions(trades);
    renderRecent(trades);
    renderMistakes(trades);
    loadGoals();
  } catch (err) {
    $('summary').textContent = `Couldn't load your trades: ${err.message}`;
  }
}

loadGreeting();
loadTrades();
