/**
 * utils/mail.js — sends plain-text email through Resend's HTTP API (no extra package).
 *
 * .env:
 *   RESEND_API_KEY  — from resend.com; without it, nothing is sent
 *   MAIL_FROM       — e.g. "Tiltiva <no-reply@yourdomain.com>" (a domain verified in Resend)
 *
 * With no key, outside production the email is printed to the server console instead,
 * so password reset can be tried locally. In production with no key it logs a warning.
 */

// Can a link reach the user? (locally it's printed to the console). When it can't, sign-up skips
// email confirmation and forgot-password uses recovery codes only (routes/auth.js).
const canSendMail = () => !!process.env.RESEND_API_KEY || process.env.NODE_ENV !== 'production';

async function sendMail({ to, subject, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('Email not sent: RESEND_API_KEY is not set.');
    } else {
      console.log(`\n── Email (not sent: no RESEND_API_KEY) ──\nTo: ${to}\nSubject: ${subject}\n\n${text}\n──\n`);
    }
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.MAIL_FROM || 'Tiltiva <onboarding@resend.dev>', to, subject, text }),
  });
  if (!res.ok) throw new Error(`Resend responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

module.exports = { sendMail, canSendMail };
