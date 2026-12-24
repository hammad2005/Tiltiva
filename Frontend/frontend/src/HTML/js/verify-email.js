/*
 * verify-email.js — the link in the sign-up email: /verify-email#token=<hex>.
 * POSTs the token to /api/auth/verify-email, which confirms the account and returns a
 * session; the user goes straight to the dashboard. The token is removed from the address bar.
 */
(async function () {
  const $ = (id) => document.getElementById(id);
  const token = (location.hash.match(/token=([a-f0-9]{64})/) || [])[1];
  if (location.hash) history.replaceState(null, '', location.pathname);

  function show(heading, html) {
    $('heading').textContent = heading;
    $('lede').hidden = true;
    $('done').innerHTML = html;
    $('done').hidden = false;
  }

  if (!token) return show('That link isn\'t complete.', '<p>Open the link from your email again, or <a href="/login">log in</a> and we\'ll send a new one.</p>');
  try {
    const res = await fetch('/api/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.token) {
      localStorage.setItem('token', data.token);
      show('You\'re in.', '<p>Your email is confirmed. Opening your journal…</p>');
      setTimeout(() => window.location.replace('/dashboard'), 900);
      return;
    }
    const p = document.createElement('p');
    p.textContent = data.message || 'This link didn\'t work.';
    show('That link didn\'t work.', '');
    $('done').append(p);
    $('done').insertAdjacentHTML('beforeend', '<p style="margin-top:1rem"><a href="/login" class="btn">Log in<span class="arr" aria-hidden="true">→</span></a></p>');
  } catch {
    show('Can\'t reach the server.', '<p>Check your connection and open the link again.</p>');
  }
})();
