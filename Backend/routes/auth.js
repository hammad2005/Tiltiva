/**
 * routes/auth.js — Authentication and user-management API endpoints
 *
 * All routes are mounted under /api/auth in server.js.
 *
 * Public routes (no token required):
 *   POST /api/auth/register  — Create a new user account
 *   POST /api/auth/login     — Authenticate and receive a JWT
 *
 * Protected routes (require "Authorization: Bearer <token>" header):
 *   GET  /api/auth/me            — Return the current user's profile
 *   PUT  /api/auth/profile       — Update name, email, bio, trading experience
 *   PUT  /api/auth/password      — Change password (requires current password)
 *   PUT  /api/auth/preferences   — Update currency, dark mode
 *   PUT  /api/auth/notifications — Toggle email/reminder/summary notification switches
 *   DELETE /api/auth/account     — Permanently delete the account and all associated data
 *
 * JWT tokens expire after 30 days.  The client stores the token in localStorage
 * and sends it with every protected request via the Authorization header.
 */

const express                        = require('express');
const router                         = express.Router();
const jwt                            = require('jsonwebtoken');
const crypto                         = require('crypto');
const bcrypt                         = require('bcryptjs');
const rateLimit                      = require('express-rate-limit');
const { body, validationResult }     = require('express-validator');
const User         = require('../models/User');
const Trade        = require('../models/Trade');
const Goal         = require('../models/Goal');
const UserSettings = require('../models/UserSettings');
const Screenshot   = require('../models/Screenshot');
const PropAccount  = require('../models/PropAccount');
const { protect }  = require('../middleware/auth');
const { sendMail, canSendMail } = require('../utils/mail');

// ── Validation helper ──────────────────────────────────────────────────────────
// Reads the result of express-validator checks and returns 400 with the first
// error message if any field failed.  Applied as middleware before route logic.
const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: errors.array()[0].msg });
  }
  next();
};

// Plain messages only: raw Mongoose errors leak field names and can echo the input back
function sendError(res, error, what, invalidMsg = 'Check the form and try again.') {
  if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ message: invalidMsg });
  console.error(`Could not ${what}:`, error);
  res.status(500).json({ message: `Could not ${what}. Please try again.` });
}

// ── Validation rule sets ───────────────────────────────────────────────────────
// Each array is spread into the route as middleware so Express runs them in order
// before the async handler.

// Rules for POST /register
const registerRules = [
  body('name')
    .trim()
    .notEmpty().withMessage('Name is required'),
  body('email')
    .trim()
    .isEmail().withMessage('Please provide a valid email address')
    .normalizeEmail(),                          // lowercases and removes dots (gmail aliases)
  body('password')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
];

// Rules for POST /login
const loginRules = [
  body('email')
    .trim()
    .isEmail().withMessage('Please provide a valid email address')
    .normalizeEmail(),
  body('password')
    .notEmpty().withMessage('Password is required'),
];

// ── Rate limiters ──────────────────────────────────────────────────────────────
// Applied only to the two public auth endpoints — all other routes require a
// valid JWT, so a brute-force attempt would fail at the middleware layer first.

// Login: 10 attempts per IP per 15 minutes.
// After the limit is hit the client receives 429 with a plain-English message.
// standardHeaders: true adds RateLimit-* headers so clients can see their quota.
// legacyHeaders: false suppresses the older X-RateLimit-* headers (redundant).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15-minute sliding window
  max: 10,                   // max 10 login attempts per IP per window
  message: { message: 'Too many login attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Register: 5 new accounts per IP per hour.
// Lower limit because legitimate users rarely need to register more than once;
// high registration rate from a single IP is almost always abuse.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1-hour sliding window
  max: 5,                    // max 5 registration attempts per IP per hour
  message: { message: 'Too many accounts created from this IP. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Forgot password: 5 emails per IP per 15 minutes; 10 attempts to use a reset link
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { message: 'Too many reset requests. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// JWT_SECRET must match the value in middleware/auth.js — both are read from .env.
const JWT_SECRET = process.env.JWT_SECRET;

// ── Helper: generateToken ──────────────────────────────────────────────────────
/**
 * Signs a new JWT containing the user's MongoDB _id.
 * The token expires in 7 days, after which the user must log in again.
 *
 * @param   {object} user — The user document (its _id and tokenVersion go in the token).
 * @returns {string}        — A signed JWT string to send to the client.
 */
const generateToken = (user) => {
  // v = the account's tokenVersion: changing the password bumps it and ends this token
  return jwt.sign({ id: user._id, v: user.tokenVersion || 0 }, JWT_SECRET, { expiresIn: '7d' });
};

// ── Email links (reset password, confirm email) ────────────────────────────────
const RESET_MINUTES = 30;
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
// Links always point at APP_URL, never at the request's Host header, which a caller controls
const appUrl = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');

// ── Sign-ups ───────────────────────────────────────────────────────────────────
// Open unless SIGNUPS_OPEN=false in the environment: a switch to close sign-ups in a hurry.
// Checked here on the server, since hiding the button wouldn't stop a direct request.
const signupsOpen = () => process.env.SIGNUPS_OPEN !== 'false';
const VERIFY_HOURS = 24;

// GET /api/auth/config — is sign-up open, and can we send email (else reset uses recovery codes)
router.get('/config', (req, res) => res.json({ signupsOpen: signupsOpen(), email: canSendMail() }));

// Recovery code: 12 characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as
// XXXX-XXXX-XXXX. ~60 bits of randomness, so a fast SHA-256 hash is enough to store it.
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function newRecoveryCode() {
  const raw = Array.from(crypto.randomBytes(12), (b) => CODE_ABC[b % CODE_ABC.length]).join('');
  return { code: raw.match(/.{4}/g).join('-'), hash: hashToken(raw) };
}


// A fresh one-time token: the link gets the token, the database only its hash
function newToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, hash: hashToken(token) };
}

function sendVerifyEmail(user, token) {
  return sendMail({
    to: user.email,
    subject: 'Confirm your Tiltiva account',
    text: `Hi ${user.name},\n\nConfirm your email to start your journal:\n${appUrl()}/verify-email#token=${token}\n\nThe link works for ${VERIFY_HOURS} hours. If you didn't sign up, ignore this email and nothing happens.\n`,
  }).catch((e) => console.error('Verify email failed:', e.message));
}

/**
 * POST /api/auth/register   { name, email, password, tradingExperience }
 *
 * Always answers 202 "check your email", whether or not the address already has an
 * account, so sign-up can't be used to find out who uses Tiltiva:
 *   new address      → account created unconfirmed; a confirmation link is emailed
 *   existing address → that owner gets an email saying someone tried, with log-in and reset links
 * The existing-address path also runs a bcrypt hash, so both take about the same time.
 *
 * While no email can be sent (production without RESEND_API_KEY) nobody could confirm, so:
 *   new address      → 201, logged straight in, with a one-time recovery code to save
 *   existing address → 409 (without email there's no private way to tell the owner)
 */
router.post('/register',
  (req, res, next) => (signupsOpen() ? next() : res.status(403).json({ message: 'Sign-ups are closed for now. Check back soon.' })),
  registerLimiter, registerRules, validate,
  async (req, res) => {
    const generic = { success: true, message: `Check your email to confirm your account. The link works for ${VERIFY_HOURS} hours.` };
    try {
      const { name, email, password, tradingExperience } = req.body;

      const existing = await User.findOne({ email });
      if (!canSendMail()) {
        if (existing) return res.status(409).json({ message: 'That email already has an account. Log in instead.' });
        const { code, hash } = newRecoveryCode();
        const user = await User.create({ name, email, password, tradingExperience, recoveryHash: hash, lastLogin: Date.now() });
        return res.status(201).json({ success: true, token: generateToken(user), recoveryCode: code });
      }
      if (existing) {
        await bcrypt.hash(password, 10);   // keep the timing the same as creating an account
        sendMail({
          to: existing.email,
          subject: 'Someone tried to sign up with your email',
          text: `Hi ${existing.name},\n\nSomeone tried to create a Tiltiva account with this email, but you already have one.\n\nLog in: ${appUrl()}/login\nForgot your password? ${appUrl()}/reset-password\n\nIf this wasn't you, you can ignore this email.\n`,
        }).catch((e) => console.error('Duplicate sign-up email failed:', e.message));
        return res.status(202).json(generic);
      }

      const { token, hash } = newToken();
      const user = await User.create({
        name, email, password, tradingExperience,
        emailVerified: false,
        verifyEmailHash: hash,
        verifyEmailExpires: Date.now() + VERIFY_HOURS * 3600 * 1000,
      });
      sendVerifyEmail(user, token);
      res.status(202).json(generic);
    } catch (error) {
      if (error.name === 'ValidationError') return res.status(400).json({ message: 'Check the form and try again.' });
      console.error('Registration error:', error);
      res.status(500).json({ message: 'Could not create the account. Please try again.' });
    }
  });

/**
 * POST /api/auth/verify-email   { token }
 * Confirms the address from the emailed link and logs the user straight in.
 */
router.post('/verify-email', resetLimiter,
  body('token').isString().isLength({ min: 64, max: 64 }).withMessage('This link is not valid.'), validate,
  async (req, res) => {
    try {
      const user = await User.findOne({ verifyEmailHash: hashToken(req.body.token), verifyEmailExpires: { $gt: Date.now() } });
      if (!user) return res.status(400).json({ message: 'This link has expired or was already used. Log in and we\'ll send a new one.' });
      user.emailVerified = true;
      user.verifyEmailHash = undefined;
      user.verifyEmailExpires = undefined;
      await user.save();
      res.json({ success: true, token: generateToken(user) });
    } catch (error) {
      console.error('Verify email error:', error);
      res.status(500).json({ message: 'Could not confirm the email. Please try again.' });
    }
  });

// ── POST /api/auth/login ───────────────────────────────────────────────────────
/**
 * Authenticate a user and return a JWT.
 *
 * Request body: { email, password }
 *
 * Steps:
 *   1. Validate that both fields were provided.
 *   2. Find the user by email, explicitly selecting the password hash (it is
 *      hidden by default via select: false on the schema).
 *   3. Use comparePassword() to check the submitted password against the stored hash.
 *   4. Update lastLogin and issue a new JWT.
 *
 * Response: 200 { success, token, user: { id, name, email, tradingExperience } }
 * Errors:   400 if email or password is missing
 *           401 if credentials are wrong (we use the same message for both
 *               "user not found" and "wrong password" to avoid user enumeration)
 *           500 on any unexpected server error
 */
// Failed logins per account (per email), on top of the per-IP limit: 5 wrong passwords in
// 15 minutes locks that email out for the rest of the window. Counted the same for emails
// with and without an account, so the lock doesn't reveal which exist. Successes don't count.
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => `login:${req.body.email}`,
  skipSuccessfulRequests: true,
  message: { message: 'Too many wrong passwords for this email. Try again in 15 minutes, or reset your password.' },
  standardHeaders: true,
  legacyHeaders: false,
});
// Compared against when the email has no account, so both answers take the same time
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

router.post('/login', loginLimiter, loginRules, validate, accountLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    // .select('+password') overrides the schema's select: false so we can compare
    const user = await User.findOne({ email }).select('+password');

    // Return the same generic message whether the user doesn't exist or the
    // password is wrong — prevents attackers from learning which emails are registered
    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // comparePassword() uses bcrypt.compare — never decrypts, just re-hashes and checks
    const isPasswordValid = await user.comparePassword(password);

    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Right password, email never confirmed: send a fresh link instead of logging in
    if (user.emailVerified === false && canSendMail()) {
      const { token, hash } = newToken();
      user.verifyEmailHash = hash;
      user.verifyEmailExpires = Date.now() + VERIFY_HOURS * 3600 * 1000;
      await user.save();
      sendVerifyEmail(user, token);
      return res.status(403).json({ message: 'Confirm your email first. We just sent you a new link.', unverified: true });
    }

    // Record when the user last signed in (displayed on the Settings → Plan page)
    user.lastLogin = Date.now();
    await user.save();

    const token = generateToken(user);

    res.json({
      success: true,
      token,
      user: {
        id:               user._id,
        name:             user.name,
        email:            user.email,
        tradingExperience: user.tradingExperience
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Could not log you in. Please try again.' });
  }
});

// ── Forgot / reset password ────────────────────────────────────────────────────

/**
 * POST /api/auth/forgot-password   { email }
 * Emails a one-time link (valid 30 minutes) if the account exists. The answer is the
 * same either way, and the email is sent in the background, so the response doesn't
 * reveal which addresses have accounts.
 */
router.post('/forgot-password', forgotLimiter, loginRules[0], validate, async (req, res) => {
  const generic = { success: true, message: `If that email has an account, a reset link is on its way. It works for ${RESET_MINUTES} minutes.` };
  try {
    const user = await User.findOne({ email: req.body.email });
    if (!user) return res.json(generic);

    const token = crypto.randomBytes(32).toString('hex');
    user.resetPasswordHash = hashToken(token);
    user.resetPasswordExpires = Date.now() + RESET_MINUTES * 60 * 1000;
    await user.save();

    // The token goes in the #fragment: browsers never send it to a server or put it in logs
    const link = `${appUrl()}/reset-password#token=${token}`;
    sendMail({
      to: user.email,
      subject: 'Reset your Tiltiva password',
      text: `Hi ${user.name},\n\nSomeone (hopefully you) asked to reset the password for your Tiltiva account.\n\nChoose a new password here:\n${link}\n\nThe link works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email: your password stays the same.\n`,
    }).catch((e) => console.error('Reset email failed:', e.message));

    res.json(generic);
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ message: 'Could not start the reset. Please try again.' });
  }
});

/**
 * POST /api/auth/reset-password   { token, password }
 * Sets a new password with the emailed token. The token works once; every existing
 * session is logged out (the password change moves passwordChangedAt).
 */
router.post('/reset-password', resetLimiter,
  body('token').isString().isLength({ min: 64, max: 64 }).withMessage('This reset link is not valid. Ask for a new one.'),
  registerRules[2], validate,
  async (req, res) => {
    try {
      const user = await User.findOne({
        resetPasswordHash: hashToken(req.body.token),
        resetPasswordExpires: { $gt: Date.now() },
      });
      if (!user) return res.status(400).json({ message: 'This reset link has expired or was already used. Ask for a new one.' });

      user.password = req.body.password;
      user.resetPasswordHash = undefined;
      user.resetPasswordExpires = undefined;
      await user.save();
      res.json({ success: true, message: 'Password updated. Log in with your new password.' });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ message: 'Could not reset the password. Please try again.' });
    }
  });

/**
 * POST /api/auth/recover   { email, code, password }
 * Sets a new password with the account's recovery code, no email needed. The code works
 * once: a new one comes back in the answer. Every session is logged out (tokenVersion).
 */
router.post('/recover', resetLimiter,
  loginRules[0], body('code').isString().isLength({ max: 40 }), registerRules[2], validate,
  async (req, res) => {
    const wrong = { message: 'That email and recovery code don\'t match.' };
    try {
      const user = await User.findOne({ email: req.body.email }).select('+recoveryHash');
      const raw = normCode(req.body.code);
      if (!user || !user.recoveryHash || raw.length !== 12 || user.recoveryHash !== hashToken(raw)) return res.status(400).json(wrong);
      const { code, hash } = newRecoveryCode();
      user.password = req.body.password;
      user.recoveryHash = hash;
      await user.save();
      res.json({ success: true, recoveryCode: code });
    } catch (error) {
      console.error('Recover error:', error);
      res.status(500).json({ message: 'Could not reset the password. Please try again.' });
    }
  });

/**
 * POST /api/auth/recovery-code   { password }   (logged in)
 * Makes a new recovery code; the old one stops working. Needs the current password.
 */
router.post('/recovery-code', protect, body('password').isString().isLength({ min: 1, max: 200 }).withMessage('Enter your password.'), validate,
  async (req, res) => {
    try {
      const user = await User.findById(req.user._id).select('+password');
      if (!user || !(await user.comparePassword(req.body.password))) return res.status(400).json({ message: 'Your password is incorrect.' });
      const { code, hash } = newRecoveryCode();
      user.recoveryHash = hash;
      await user.save();
      res.json({ success: true, recoveryCode: code });
    } catch (error) {
      console.error('Recovery code error:', error);
      res.status(500).json({ message: 'Could not make a new code. Please try again.' });
    }
  });

// ── GET /api/auth/me ───────────────────────────────────────────────────────────
/**
 * Return the full profile of the currently authenticated user.
 *
 * The `protect` middleware has already verified the token and attached the
 * user to req.user, but we re-fetch here to ensure the data is current
 * (the middleware's cached copy could be stale if another tab changed it).
 *
 * Response: 200 { success, user }
 * Errors:   404 if the user no longer exists
 *           401 (from protect middleware) if no valid token
 */
router.get('/me', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
});

// ── PUT /api/auth/profile ──────────────────────────────────────────────────────
/**
 * Update the user's public profile fields: name, email, bio, tradingExperience.
 *
 * Uses findByIdAndUpdate with { new: true } so the response contains the
 * updated document rather than the pre-update version.
 * runValidators: true re-runs schema validation (e.g. email format check).
 *
 * Request body: { name, email, tradingExperience, bio }
 * Response: 200 { success, user }
 * Errors:   400 on validation failure (e.g. invalid email format)
 */
const profileRules = [
  body('email').optional().trim().isEmail().withMessage('Please provide a valid email address').normalizeEmail(),
  body('name').optional().trim().notEmpty().withMessage('Name can\'t be empty').isLength({ max: 80 }),
  body('bio').optional({ values: 'null' }).isString().isLength({ max: 300 }).withMessage('Bio is too long'),
];
router.put('/profile', protect, profileRules, validate, async (req, res) => {
  try {
    const { name, email, tradingExperience, bio, currentPassword } = req.body;
    const user = await User.findById(req.user._id).select('+password');

    // A stolen session must not be able to take over the account by changing its email
    if (email !== undefined && email !== user.email) {
      if (!currentPassword || !(await user.comparePassword(currentPassword))) {
        return res.status(400).json({ message: 'Enter your current password to change your email.', needPassword: true });
      }
      if (await User.exists({ email })) return res.status(400).json({ message: 'That email can\'t be used. Try another.' });
      user.email = email;
    }
    if (name !== undefined) user.name = name;
    if (tradingExperience !== undefined) user.tradingExperience = tradingExperience;
    if (bio !== undefined) user.bio = bio;
    await user.save();
    res.json({ success: true, user: await User.findById(user._id) });
  } catch (error) {
    if (error.name === 'ValidationError') return res.status(400).json({ message: 'Check the form and try again.' });
    console.error('Profile update error:', error);
    res.status(500).json({ message: 'Could not save the profile. Please try again.' });
  }
});

// ── PUT /api/auth/password ─────────────────────────────────────────────────────
/**
 * Change the user's password.
 *
 * Requires the current password to prevent an attacker with a stolen session
 * from locking the real owner out of their account.
 *
 * Steps:
 *   1. Validate both fields are present.
 *   2. Load the user with the password hash (hidden by default).
 *   3. Verify the submitted currentPassword matches the stored hash.
 *   4. Set the new password — the pre-save hook will hash it before saving.
 *
 * Request body: { currentPassword, newPassword }
 * Response: 200 { success, message }
 * Errors:   400 if fields are missing or currentPassword is wrong
 */
router.put('/password', protect, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'Both passwords are required' });
    }

    // Re-select +password because protect middleware loads the user without it
    const user = await User.findById(req.user._id).select('+password');
    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    // Assigning to user.password marks the field as modified — the pre-save
    // hook will detect this and hash the new value automatically
    user.password = newPassword;
    await user.save();
    // Other sessions are now logged out; this one carries on with a fresh token
    res.json({ success: true, message: 'Password updated successfully', token: generateToken(user) });
  } catch (error) {
    sendError(res, error, 'update the password', 'The new password needs at least 8 characters.');
  }
});

// ── PUT /api/auth/preferences ──────────────────────────────────────────────────
/**
 * Update some of the user's preferences.
 *
 * Only the fields sent are changed, so the sidebar's dark-mode toggle can send
 * { darkMode } alone without resetting the currency. Unknown fields are ignored.
 * Valid fields: { currency, darkMode }
 *
 * Request body: any of { currency, darkMode }
 * Response: 200 { success, user }
 */
const PREF_FIELDS = ['currency', 'darkMode'];
router.put('/preferences', protect, async (req, res) => {
  try {
    const set = {};
    for (const k of PREF_FIELDS) if (req.body[k] !== undefined) set[`preferences.${k}`] = req.body[k];
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: set },
      { new: true, runValidators: true }
    );
    res.json({ success: true, user });
  } catch (error) {
    sendError(res, error, 'save preferences');
  }
});

// ── PUT /api/auth/notifications ────────────────────────────────────────────────
/**
 * Replace the user's notification preferences with the submitted body.
 *
 * Valid fields: { email, tradeReminders, weeklySummary, goalAchievements }
 * All are booleans — true means the user wants to receive that notification type.
 *
 * Request body: { email, tradeReminders, weeklySummary, goalAchievements }
 * Response: 200 { success, user }
 */
router.put('/notifications', protect, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { notifications: req.body }, // Replace the whole notifications sub-document
      { new: true }
    );
    res.json({ success: true, user });
  } catch (error) {
    sendError(res, error, 'save notifications');
  }
});

// ── DELETE /api/auth/account ───────────────────────────────────────────────────
/**
 * Permanently delete the user's account and every piece of data linked to it.
 *
 * Runs four delete operations in parallel with Promise.all for efficiency:
 *   1. Delete all Trade documents owned by this user
 *   2. Delete all Goal documents owned by this user
 *   3. Delete the UserSettings document for this user
 *   4. Delete the User document itself
 *
 * This is irreversible — there is no soft-delete or recovery mechanism.
 * The client should clear localStorage (token) and redirect to /login after success.
 *
 * Response: 200 { success, message }
 * Errors:   500 on any unexpected server error
 */
router.delete('/account', protect, async (req, res) => {
  try {
    const userId = req.user._id;
    const me = await User.findById(userId).select('+password');
    if (!req.body?.password || !(await me.comparePassword(req.body.password))) {
      return res.status(400).json({ message: 'Your password is incorrect.' });
    }

    // Run all deletions concurrently — no operation depends on another completing first
    await Promise.all([
      Trade.deleteMany({ user: userId }),        // All trade journal entries
      Goal.deleteMany({ user: userId }),         // All goals and their milestones
      UserSettings.deleteMany({ user: userId }), // Setups, mistake tags, rules
      Screenshot.deleteMany({ user: userId }),   // Chart images
      PropAccount.deleteMany({ user: userId }),  // Prop firm accounts, fees and payouts
      User.findByIdAndDelete(userId),            // The account itself
    ]);

    res.json({ success: true, message: 'Account deleted' });
  } catch (error) {
    console.error('Account deletion error:', error);
    res.status(500).json({ message: 'Could not delete the account. Please try again.' });
  }
});

module.exports = router;
