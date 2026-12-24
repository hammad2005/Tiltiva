/*
 * register.js — behaviour for register.html (external file: Helmet's CSP blocks inline scripts)
 * Live password length hint, confirm-match hint, client-side validation,
 * then POST /api/auth/register. The server answers "check your email" whether or not the
 * address already has an account (so sign-up can't reveal who uses the app); the emailed
 * link (/verify-email) confirms the account and logs the user in. While sign-ups are
 * closed, signups.js hides the form and shows the closed notice instead.
 */
const $ = (id) => document.getElementById(id);
const form = $('registerForm');
const nameIn = $('fullName'), email = $('email'), password = $('password'), confirmIn = $('confirmPassword');
const experience = $('experience'), terms = $('terms');
const submit = $('submit'), label = submit.querySelector('.label');
const alertBox = $('alert'), alertText = $('alertText');

// The server's only rule is 8+ characters
const RULES = { length: (p) => p.length >= 8 };

function hint(id, message, kind = '') {
  const el = $(id);
  el.textContent = message;
  el.className = 'hint' + (kind ? ' ' + kind : '');
}
function invalid(input, bad) { input.setAttribute('aria-invalid', bad ? 'true' : 'false'); }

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

// ── Live password feedback ──
function updateStrength() {
  const n = password.value.length;
  hint('passwordHint', !n ? '' : n < 8 ? `${8 - n} more character${8 - n === 1 ? '' : 's'}` : 'Long enough', n >= 8 ? 'ok' : '');
}

function updateMatch() {
  if (!confirmIn.value) { hint('confirmHint', ''); return; }
  const same = confirmIn.value === password.value;
  hint('confirmHint', same ? 'Passwords match' : 'Doesn\'t match yet', same ? 'ok' : '');
  if (same) invalid(confirmIn, false);
}

password.addEventListener('input', () => { invalid(password, false); updateStrength(); updateMatch(); });
confirmIn.addEventListener('input', updateMatch);
nameIn.addEventListener('input', () => { invalid(nameIn, false); hint('nameHint', ''); });
email.addEventListener('input', () => { invalid(email, false); hint('emailHint', ''); });
experience.addEventListener('change', () => { experience.removeAttribute('aria-invalid'); hint('experienceHint', ''); });
terms.addEventListener('change', () => { invalid(terms, false); hint('termsHint', ''); });

$('reveal').addEventListener('click', (e) => {
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  e.currentTarget.textContent = show ? 'Hide' : 'Show';
  e.currentTarget.setAttribute('aria-pressed', String(show));
  password.focus();
});

// ── Submit ──
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.classList.remove('show');

  const name = nameIn.value.trim();
  const emailValue = email.value.trim();
  const xp = form.querySelector('input[name="tradingExperience"]:checked');
  const problems = [];   // [element to focus, hint id, message]

  if (!name) problems.push([nameIn, 'nameHint', 'Enter your name']);
  if (!emailValue) problems.push([email, 'emailHint', 'Enter your email']);
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) problems.push([email, 'emailHint', 'That doesn\'t look like an email address']);
  if (!RULES.length(password.value)) problems.push([password, 'passwordHint', 'Use at least 8 characters']);
  if (password.value && confirmIn.value !== password.value) problems.push([confirmIn, 'confirmHint', 'Passwords don\'t match']);
  if (!xp) problems.push([experience, 'experienceHint', 'Pick the closest one']);
  if (!terms.checked) problems.push([terms, 'termsHint', 'Please agree to continue']);

  for (const [el, id, msg] of problems) {
    hint(id, msg);
    if (el === experience) experience.setAttribute('aria-invalid', 'true'); else invalid(el, true);
  }
  if (problems.length) {
    const first = problems[0][0];
    (first === experience ? experience.querySelector('input') : first).focus();
    return;
  }

  setBusy(true, 'Creating your account…');
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email: emailValue, password: password.value, tradingExperience: xp.value })
    });
    const data = await res.json().catch(() => ({}));

    // No email yet (server answers 201): logged straight in; save the recovery code before going on
    if (res.status === 201 && data.token) {
      localStorage.setItem('token', data.token);
      form.hidden = true;
      alertBox.classList.remove('show');
      $('heading').textContent = 'Save your recovery code.';
      $('lede').textContent = 'If you forget your password, this code gets you back in. Keep it somewhere safe, like a password manager. Each code works once.';
      const check = document.createElement('label');
      check.className = 'saved-check';
      check.innerHTML = '<input type="checkbox"> I\'ve saved my recovery code';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn btn-lg';
      go.disabled = true;
      go.textContent = 'Go to my journal →';
      check.querySelector('input').addEventListener('change', (e) => { go.disabled = !e.target.checked; });
      go.addEventListener('click', () => { window.location.href = '/dashboard'; });
      $('done').replaceChildren(recoveryCodeBox(data.recoveryCode), check, go);
      $('done').hidden = false;
      return;
    }
    if (res.ok) {
      form.hidden = true;
      alertBox.classList.remove('show');
      $('heading').textContent = 'Check your email.';
      $('lede').textContent = '';
      const p = document.createElement('p');
      p.textContent = `We sent a link to ${emailValue}. Open it to confirm your account and you're in.`;
      $('done').replaceChildren(p);
      $('done').insertAdjacentHTML('beforeend', '<small>Nothing after a few minutes? Check spam. The link works for 24 hours; logging in later sends a fresh one.</small>');
      $('done').hidden = false;
      return;
    }
    showAlert(data.message || 'Couldn\'t create your account. Please try again.');
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy(false, 'Create account');
});
