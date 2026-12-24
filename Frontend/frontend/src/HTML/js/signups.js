/*
 * signups.js — on the register page, show the form only while sign-ups are open
 * (GET /api/auth/config; the server's SIGNUPS_OPEN switch). data-signup elements show
 * while open, data-signup-closed ones while closed. The server refuses closed sign-ups anyway.
 * While the server can't send email (cfg.email false) the lede drops the confirm-by-email line.
 */
fetch('/api/auth/config').then((r) => r.json()).catch(() => ({ signupsOpen: false })).then((cfg) => {
  document.querySelectorAll('[data-signup]').forEach((el) => { el.hidden = !cfg.signupsOpen; });
  document.querySelectorAll('[data-signup-closed]').forEach((el) => { el.hidden = !!cfg.signupsOpen; });
  if (cfg.email === false && document.getElementById('lede')) document.getElementById('lede').textContent = 'Takes a minute, then you can log your first trade.';
});
