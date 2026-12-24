/*
 * reset-password.js — behaviour for reset-password.html
 * No token in the URL: ask for an email and POST /api/auth/forgot-password.
 * #token=<hex> (the emailed link): choose a new password and POST /api/auth/reset-password.
 * The token is read from the #fragment and then removed from the address bar.
 * Or a recovery code: POST /api/auth/recover. While the server can't send email
 * (GET /api/auth/config → email: false) that's the only way, so it opens straight on it.
 */
const $ = (id) => document.getElementById(id);
const token = (location.hash.match(/token=([a-f0-9]{64})/) || [])[1];
if (location.hash) history.replaceState(null, '', location.pathname);
// The link pasted into this same tab only changes the #fragment: reload to pick it up
window.addEventListener('hashchange', () => { if (/token=/.test(location.hash)) location.reload(); });

function showAlert(message) {
  $('alertText').textContent = message;
  $('alert').classList.remove('show');
  void $('alert').offsetWidth;          // restart the nudge animation on repeat errors
  $('alert').classList.add('show');
}
function setBusy(btn, busy, text) {
  btn.disabled = busy;
  btn.classList.toggle('busy', busy);
  btn.querySelector('.label').textContent = text;
}
function setFieldError(input, hint, message) {
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  hint.textContent = message;
}
function finish(html) {
  $('requestForm').hidden = $('resetForm').hidden = $('codeForm').hidden = true;
  $('alert').classList.remove('show');
  $('done').innerHTML = html;
  $('done').hidden = false;
}
async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

/* ── Step 1: ask for a link ────────────────────────────────────────────── */

$('email').addEventListener('input', () => setFieldError($('email'), $('emailHint'), ''));
$('requestForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setFieldError($('email'), $('emailHint'), email ? 'That doesn\'t look like an email address' : 'Enter your email');
    $('email').focus();
    return;
  }
  setBusy($('requestBtn'), true, 'Sending…');
  try {
    const { ok, data } = await post('/api/auth/forgot-password', { email });
    if (ok) {
      $('heading').textContent = 'Check your email.';
      $('lede').textContent = '';
      const done = document.createElement('p');
      done.textContent = data.message;
      finish('');
      $('done').append(done);
      $('done').insertAdjacentHTML('beforeend', '<small>Nothing after a few minutes? Check spam, or <a href="/reset-password">try again</a>.</small>');
      return;
    }
    showAlert(data.message || 'Couldn\'t send the link. Please try again.');
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy($('requestBtn'), false, 'Send reset link');
});

/* ── Or: recovery code ─────────────────────────────────────────────────── */

function showCodeForm(emailWorks) {
  $('requestForm').hidden = true;
  $('codeForm').hidden = false;
  $('lede').textContent = emailWorks
    ? 'Enter your email, the recovery code you saved, and a new password.'
    : 'Enter your email, the recovery code you saved when you signed up, and a new password.';
  document.querySelectorAll('[data-email]').forEach((el) => { el.hidden = true; });
  document.querySelectorAll('[data-code]').forEach((el) => { el.hidden = false; });
  $('cEmail').value ||= $('email').value;
  ($('cEmail').value ? $('cCode') : $('cEmail')).focus();
}
$('useCode').addEventListener('click', (e) => { e.preventDefault(); showCodeForm(true); });
if (!token) {
  fetch('/api/auth/config').then((r) => r.json()).then((cfg) => { if (cfg.email === false) { showCodeForm(false); $('useCode').hidden = true; } }).catch(() => {});
}

['cEmail', 'cCode', 'cPassword'].forEach((id) => $(id).addEventListener('input', () => setFieldError($(id), $(id + 'Hint'), '')));
$('codeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('cEmail').value.trim(), code = $('cCode').value.trim(), pw = $('cPassword').value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setFieldError($('cEmail'), $('cEmailHint'), 'Enter your email'); $('cEmail').focus(); return; }
  if (code.replace(/[^a-z0-9]/gi, '').length !== 12) { setFieldError($('cCode'), $('cCodeHint'), 'The code has 12 letters and numbers'); $('cCode').focus(); return; }
  if (pw.length < 8) { setFieldError($('cPassword'), $('cPasswordHint'), 'Use at least 8 characters'); $('cPassword').focus(); return; }
  setBusy($('codeBtn'), true, 'Saving…');
  try {
    const { ok, data } = await post('/api/auth/recover', { email, code, password: pw });
    if (ok) {
      localStorage.removeItem('token');
      $('heading').textContent = 'Password updated.';
      $('lede').textContent = 'That recovery code is used up. Here\'s your new one: save it, then log in with your new password.';
      finish('');
      const login = document.createElement('p');
      login.innerHTML = '<a href="/login" class="btn">Log in<span class="arr" aria-hidden="true">→</span></a>';
      $('done').append(recoveryCodeBox(data.recoveryCode), login);
      return;
    }
    showAlert(data.message || 'Couldn\'t reset the password. Please try again.');
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy($('codeBtn'), false, 'Set new password');
});

/* ── Step 2: choose a new password ─────────────────────────────────────── */

if (token) {
  $('requestForm').hidden = true;
  $('resetForm').hidden = false;
  $('heading').textContent = 'Choose a new password.';
  $('lede').textContent = 'At least 8 characters. Every device is logged out afterwards, so you\'ll log in again with the new one.';
  $('password').focus();
}

$('reveal').addEventListener('click', () => {
  const show = $('password').type === 'password';
  $('password').type = $('confirm').type = show ? 'text' : 'password';
  $('reveal').textContent = show ? 'Hide' : 'Show';
  $('reveal').setAttribute('aria-pressed', String(show));
  $('password').focus();
});
$('password').addEventListener('input', () => setFieldError($('password'), $('passwordHint'), ''));
$('confirm').addEventListener('input', () => setFieldError($('confirm'), $('confirmHint'), ''));

$('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('password').value, confirm = $('confirm').value;
  if (pw.length < 8) { setFieldError($('password'), $('passwordHint'), 'Use at least 8 characters'); $('password').focus(); return; }
  if (pw !== confirm) { setFieldError($('confirm'), $('confirmHint'), 'The two passwords don\'t match'); $('confirm').focus(); return; }
  setBusy($('resetBtn'), true, 'Saving…');
  try {
    const { ok, data } = await post('/api/auth/reset-password', { token, password: pw });
    if (ok) {
      localStorage.removeItem('token');
      $('heading').textContent = 'Password updated.';
      $('lede').textContent = '';
      finish('<p>Log in with your new password.</p><p style="margin-top:1rem"><a href="/login" class="btn">Log in<span class="arr" aria-hidden="true">→</span></a></p>');
      return;
    }
    showAlert(data.message || 'Couldn\'t reset the password. Please try again.');
    if (/expired|already used|not valid/i.test(data.message || '')) {
      $('resetForm').hidden = true;
      $('done').hidden = false;
      $('done').innerHTML = '<p><a href="/reset-password">Ask for a new link</a></p>';
    }
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy($('resetBtn'), false, 'Set new password');
});
