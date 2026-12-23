/*
 * theme-init.js — loaded (not deferred) in the <head> of every app page so dark mode
 * applies before the first paint, with no white flash. The choice lives in
 * localStorage 'theme'; shell.js keeps it in step with the account's darkMode preference.
 */
if (localStorage.getItem('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
