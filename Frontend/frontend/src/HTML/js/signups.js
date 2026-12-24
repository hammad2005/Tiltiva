/*
 * signups.js — on the register page, show the form only while sign-ups are open
 * (GET /api/auth/config; the server's SIGNUPS_OPEN switch). data-signup elements show
 * while open, data-signup-closed ones while closed. The server refuses closed sign-ups anyway.
 */
fetch('/api/auth/config').then((r) => r.json()).catch(() => ({ signupsOpen: false })).then((cfg) => {
  document.querySelectorAll('[data-signup]').forEach((el) => { el.hidden = !cfg.signupsOpen; });
  document.querySelectorAll('[data-signup-closed]').forEach((el) => { el.hidden = !!cfg.signupsOpen; });
});
