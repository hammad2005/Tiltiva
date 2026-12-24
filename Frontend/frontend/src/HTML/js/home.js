/*
 * home.js — the landing page's motion, all of it optional:
 *  1. Challenge simulation: 40 made-up 30-day prop challenges drawn one after another on
 *     #simCanvas, each ending at the target (passed), the loss limit (blown) or the last
 *     day (ran out). Loops while on screen; pauses off screen and in background tabs.
 *  2. Feature sections fade up as they scroll in.
 *  3. The top bar gets slimmer once the page scrolls.
 * With prefers-reduced-motion the simulation is drawn finished and nothing else moves.
 */
(function () {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── 3. Header ─────────────────────────────────────────────────────────── */
  const nav = document.querySelector('body > nav');
  const onScroll = () => nav.classList.toggle('scrolled', scrollY > 24);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ── 2. Fade-ups ───────────────────────────────────────────────────────── */
  if (!still && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    document.querySelectorAll('section.block > .wrap, section.closing > .wrap').forEach((el) => {
      if (el.getBoundingClientRect().top < innerHeight) return;   // already on screen: leave it be
      el.classList.add('fade');
      io.observe(el);
    });
  }

  /* ── 1. Challenge simulation ───────────────────────────────────────────── */
  const canvas = document.getElementById('simCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const RULES = { target: 3000, maxLoss: -2000, days: 30, perDay: 2 };
  const STRAT = { winRate: 0.45, risk: 300, payoff: 1.5 };
  const RUNS = 40, STEPS = RULES.days * RULES.perDay;
  const DRAW_MS = 1500, GAP_MS = 230, HOLD_MS = 3500, FADE_MS = 600;

  // One challenge: trade by trade until the target, the loss limit or the last day
  function run() {
    let bal = 0;
    const pts = [0];
    for (let i = 0; i < STEPS; i++) {
      const size = STRAT.risk * (0.6 + Math.random() * 0.8);
      bal += Math.random() < STRAT.winRate ? size * STRAT.payoff : -size;
      if (bal >= RULES.target) { pts.push(RULES.target); return { pts, end: 'pass' }; }
      if (bal <= RULES.maxLoss) { pts.push(RULES.maxLoss); return { pts, end: 'blown' }; }
      pts.push(bal);
    }
    return { pts, end: 'out' };
  }

  let W = 0, H = 0, colors = {};
  function size() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    colors = { pass: v('--win'), blown: v('--loss'), out: v('--faint'), ink: v('--ink'), line: v('--line'), muted: v('--muted'), mono: v('--mono') };
  }

  const PAD = { l: 14, r: 14, t: 30, b: 30 };
  const x = (i) => PAD.l + (i / STEPS) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + ((RULES.target - v) / (RULES.target - RULES.maxLoss)) * (H - PAD.t - PAD.b);

  function frame(runs, now, fade) {
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = fade;
    // Rule lines
    ctx.font = `11px ${colors.mono}`;
    ctx.lineWidth = 1;
    [[RULES.target, colors.pass, 'Target +$3,000', -8], [0, colors.line, 'Start', -8], [RULES.maxLoss, colors.blown, 'Max loss −$2,000', 16]].forEach(([v, c, label, dy]) => {
      ctx.strokeStyle = c; ctx.setLineDash(v === 0 ? [] : [4, 4]);
      ctx.beginPath(); ctx.moveTo(PAD.l, y(v) + 0.5); ctx.lineTo(W - PAD.r, y(v) + 0.5); ctx.stroke();
      ctx.fillStyle = v === 0 ? colors.muted : c;
      ctx.textAlign = v === 0 ? 'right' : 'left';   // "Start" sits at the far end, clear of the lines leaving it
      ctx.fillText(label, v === 0 ? W - PAD.r : PAD.l, y(v) + dy);
    });
    ctx.setLineDash([]);
    ctx.fillStyle = colors.muted; ctx.textAlign = 'right';
    ctx.fillText(`day ${RULES.days}`, W - PAD.r, y(RULES.maxLoss) + 16);
    ctx.textAlign = 'left';

    // Finished runs first (faint), then the ones still drawing (solid) on top
    const live = [];
    runs.forEach((r) => {
      const p = now - r.start;
      if (p <= 0) return;
      const n = Math.min(r.pts.length - 1, Math.floor((p / DRAW_MS) * STEPS));
      if (n < r.pts.length - 1) { live.push([r, n, p]); return; }
      path(r.pts, r.pts.length - 1, colors[r.end], 0.22, 1.25);
      dot(r.pts.length - 1, r.pts[r.pts.length - 1], colors[r.end], 2.5);
    });
    live.forEach(([r, n, p]) => {
      // Ease between steps so the head glides instead of ticking
      const f = (p / DRAW_MS) * STEPS - n;
      const vNow = r.pts[n] + (r.pts[n + 1] - r.pts[n]) * f;
      path(r.pts, n, colors.ink, 0.85, 1.5, vNow, n + f);
      dot(n + f, vNow, colors.ink, 3);
    });
    ctx.globalAlpha = 1;
  }
  function path(pts, n, color, alpha, width, vHead, iHead) {
    ctx.save();
    ctx.globalAlpha *= alpha; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(x(0), y(pts[0]));
    for (let i = 1; i <= n; i++) ctx.lineTo(x(i), y(pts[i]));
    if (vHead !== undefined) ctx.lineTo(x(iHead), y(vHead));
    ctx.stroke(); ctx.restore();
  }
  function dot(i, v, color, r) {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x(i), y(v), r, 0, Math.PI * 2); ctx.fill();
  }

  const out = { pass: document.getElementById('simPass'), blown: document.getElementById('simBlown'), out: document.getElementById('simOut'), rate: document.getElementById('simRate') };
  function tally(runs, now) {
    const c = { pass: 0, blown: 0, out: 0 };
    runs.forEach((r) => { if (now - r.start >= ((r.pts.length - 1) / STEPS) * DRAW_MS) c[r.end]++; });
    const done = c.pass + c.blown + c.out;
    out.pass.textContent = c.pass; out.blown.textContent = c.blown; out.out.textContent = c.out;
    out.rate.textContent = done ? `${Math.round((c.pass / done) * 100)}%` : '—';
  }

  const newCycle = () => Array.from({ length: RUNS }, (_, i) => ({ ...run(), start: i * GAP_MS }));
  let runs = newCycle(), t = 0, last = 0, visible = false, raf = 0;
  const LENGTH = (RUNS - 1) * GAP_MS + DRAW_MS;

  function tick(ts) {
    raf = 0;
    if (!visible || document.hidden) { last = 0; return; }
    t += last ? Math.min(ts - last, 50) : 0;   // a long pause (tab switch) resumes where it left off
    last = ts;
    if (t > LENGTH + HOLD_MS + FADE_MS) { runs = newCycle(); t = 0; }
    const fade = t > LENGTH + HOLD_MS ? 1 - (t - LENGTH - HOLD_MS) / FADE_MS : 1;
    frame(runs, t, Math.max(fade, 0));
    tally(runs, t);
    raf = requestAnimationFrame(tick);
  }
  const wake = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(tick); };

  size();
  if (still) {
    frame(runs, Infinity, 1); tally(runs, Infinity);
    addEventListener('resize', () => { size(); frame(runs, Infinity, 1); });
    return;
  }
  frame(runs, 0, 1);
  addEventListener('resize', () => { size(); frame(runs, t, 1); });
  document.addEventListener('visibilitychange', wake);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }, { threshold: 0.2 }).observe(canvas);
})();
