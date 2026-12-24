/*
 * login.js — behaviour for login.html (external file: Helmet's CSP blocks inline scripts)
 * Validates fields client-side, posts JSON to /api/auth/login, stores the JWT as
 * localStorage 'token' (the key every app page reads) and opens the dashboard.
 */
const form       = document.getElementById('loginForm');
const email      = document.getElementById('email');
const password   = document.getElementById('password');
const emailHint  = document.getElementById('emailHint');
const passHint   = document.getElementById('passwordHint');
const submit     = document.getElementById('submit');
const label      = submit.querySelector('.label');
const alertBox   = document.getElementById('alert');
const alertText  = document.getElementById('alertText');
const reveal     = document.getElementById('reveal');

function setFieldError(input, hint, message) {
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  hint.classList.remove('caps');
  hint.textContent = message;
}

function showAlert(message) {
  alertText.textContent = message;
  alertBox.classList.remove('show');
  void alertBox.offsetWidth;          // restart the nudge animation on repeat errors
  alertBox.classList.add('show');
}

function setBusy(busy, text) {
  submit.disabled = busy;
  submit.classList.toggle('busy', busy);
  label.textContent = text;
}

// Show / Hide password
reveal.addEventListener('click', () => {
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  reveal.textContent = show ? 'Hide' : 'Show';
  reveal.setAttribute('aria-pressed', String(show));
  password.focus();
});

// Caps Lock warning while typing the password (only when there is no real error showing)
function capsCheck(e) {
  if (!e.getModifierState || password.getAttribute('aria-invalid') === 'true') return;
  const on = e.getModifierState('CapsLock');
  passHint.classList.toggle('caps', on);
  passHint.textContent = on ? 'Caps Lock is on' : '';
}
password.addEventListener('keydown', capsCheck);
password.addEventListener('keyup', capsCheck);

// Clear a field's error as soon as the user edits it
email.addEventListener('input', () => setFieldError(email, emailHint, ''));
password.addEventListener('input', () => setFieldError(password, passHint, ''));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.classList.remove('show');

  const emailValue = email.value.trim();
  let firstBad = null;
  if (!emailValue) { setFieldError(email, emailHint, 'Enter your email'); firstBad = email; }
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) { setFieldError(email, emailHint, 'That doesn\'t look like an email address'); firstBad = email; }
  if (!password.value) { setFieldError(password, passHint, 'Enter your password'); firstBad = firstBad || password; }
  if (firstBad) { firstBad.focus(); return; }

  setBusy(true, 'Checking…');
  try {
    const res  = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailValue, password: password.value })
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok && data.token) {
      localStorage.setItem('token', data.token);
      setBusy(true, 'Opening your journal…');
      window.location.replace('/dashboard');
      return;
    }
    // 401 = wrong email/password (server keeps it generic on purpose), 429 = rate limited
    showAlert(res.status === 401 ? 'That email and password don\'t match. Check both and try again.'
                                 : (data.message || 'Couldn\'t log you in. Please try again.'));
    if (res.status === 401) { password.select(); }
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy(false, 'Log in');
});
