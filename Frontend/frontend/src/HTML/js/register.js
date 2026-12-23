/*
 * register.js — behaviour for register.html (external file: Helmet's CSP blocks inline scripts)
 * Live password rules + strength meter, confirm-match hint, client-side validation,
 * then POST /api/auth/register. The API returns a JWT, so the new user is logged in
 * immediately (localStorage 'token', the key every app page reads) and sent to /dashboard.
 */
const $ = (id) => document.getElementById(id);
const form = $('registerForm');
const nameIn = $('fullName'), email = $('email'), password = $('password'), confirmIn = $('confirmPassword');
const experience = $('experience'), terms = $('terms');
const submit = $('submit'), label = submit.querySelector('.label');
const alertBox = $('alert'), alertText = $('alertText');

// Server rule is only "8+ characters"; the other three are advice that fills the meter
const RULES = {
  length: (p) => p.length >= 8,
  case:   (p) => /[a-z]/.test(p) && /[A-Z]/.test(p),
  digit:  (p) => /[0-9]/.test(p),
  symbol: (p) => /[^a-zA-Z0-9]/.test(p),
};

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
  const p = password.value;
  let score = 0;
  document.querySelectorAll('#rules li').forEach((li) => {
    const ok = RULES[li.dataset.rule](p);
    li.classList.toggle('ok', ok);
    if (ok) score++;
  });
  $('strength').dataset.score = p ? String(score) : '0';
}

function updateMatch() {
  if (!confirmIn.value) { hint('confirmHint', ''); return; }
  const same = confirmIn.value === password.value;
  hint('confirmHint', same ? 'Passwords match' : 'Doesn\'t match yet', same ? 'ok' : '');
  if (same) invalid(confirmIn, false);
}

password.addEventListener('input', () => { updateStrength(); updateMatch(); invalid(password, false); hint('passwordHint', ''); });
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

    if (res.ok && data.token) {
      localStorage.setItem('token', data.token);
      setBusy(true, 'Opening your journal…');
      window.location.replace('/dashboard');
      return;
    }
    if (res.status === 400 && /exists/i.test(data.message || '')) {
      invalid(email, true);
      hint('emailHint', 'There\'s already an account with this email.');
      email.focus();
      showAlert('That email is already registered. Log in instead, or use a different email.');
    } else {
      showAlert(data.message || 'Couldn\'t create your account. Please try again.');
    }
  } catch {
    showAlert('Can\'t reach the server. Check your connection and try again.');
  }
  setBusy(false, 'Create account');
});
