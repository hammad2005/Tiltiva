/**
 * routes/prop.js — prop firm accounts, their expenses and payouts. Mounted at /api/prop, JWT required.
 *
 *   GET    /api/prop                        — all accounts with their entries, newest first
 *   POST   /api/prop                        — create an account
 *   PUT    /api/prop/:id                    — update an account's details
 *   DELETE /api/prop/:id                    — delete an account and its entries
 *   POST   /api/prop/:id/entries            — add an expense or payout  { type, amount, date, note }
 *   DELETE /api/prop/:id/entries/:entryId   — remove one
 *
 * Totals are worked out in the page from the entries, so they can never drift.
 */

const express     = require('express');
const router      = express.Router();
const PropAccount = require('../models/PropAccount');
const Trade       = require('../models/Trade');
const { protect } = require('../middleware/auth');
const { friendly } = require('../utils/errors');

router.use(protect);

// Fields a client may set on an account; user, entries and _id are never taken from the body
const EDITABLE = ['firm', 'label', 'size', 'kind', 'stage', 'status', 'startDate', 'notes'];
const pick = (body) => Object.fromEntries(EDITABLE.filter((k) => body[k] !== undefined).map((k) => [k, body[k] === '' ? null : body[k]]));

// 400 for bad input and malformed ids, 500 for anything else
function fail(res, e, what) {
  if (e.name === 'CastError' && /_id$/.test(e.path)) return res.status(404).json({ message: 'Not found' });
  if (e.name === 'ValidationError' || e.name === 'CastError') return res.status(400).json({ message: friendly(e, 'Check the fields and try again.') });
  console.error(`Prop ${what} error:`, e);
  res.status(500).json({ message: `Error ${what}` });
}

router.get('/', async (req, res) => {
  try {
    res.json({ success: true, accounts: await PropAccount.find({ user: req.user._id }).sort({ startDate: -1, createdAt: -1 }) });
  } catch (e) { fail(res, e, 'loading accounts'); }
});

router.post('/', async (req, res) => {
  try {
    if (await PropAccount.countDocuments({ user: req.user._id }) >= 200) return res.status(400).json({ message: 'You can track up to 200 prop accounts.' });
    const account = await PropAccount.create({ ...pick(req.body), user: req.user._id });
    res.status(201).json({ success: true, account });
  } catch (e) { fail(res, e, 'creating account'); }
});

router.put('/:id', async (req, res) => {
  try {
    const account = await PropAccount.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, pick(req.body), { new: true, runValidators: true });
    if (!account) return res.status(404).json({ message: 'Account not found' });
    res.json({ success: true, account });
  } catch (e) { fail(res, e, 'updating account'); }
});

router.delete('/:id', async (req, res) => {
  try {
    const gone = await PropAccount.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!gone) return res.status(404).json({ message: 'Account not found' });
    // The trades stay, unlinked. Eval trades stay eval: deleting a failed eval mustn't turn its P&L into real money
    await Trade.updateMany({ user: req.user._id, propAccount: gone._id }, { propAccount: null });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'deleting account'); }
});

router.post('/:id/entries', async (req, res) => {
  try {
    const account = await PropAccount.findOne({ _id: req.params.id, user: req.user._id });
    if (!account) return res.status(404).json({ message: 'Account not found' });
    const { type, amount, date, note } = req.body;
    account.entries.push({ type, amount: Number(amount), date, note });
    await account.save();
    res.status(201).json({ success: true, account });
  } catch (e) { fail(res, e, 'adding entry'); }
});

router.delete('/:id/entries/:entryId', async (req, res) => {
  try {
    const account = await PropAccount.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id, 'entries._id': req.params.entryId },
      { $pull: { entries: { _id: req.params.entryId } } },
      { new: true });
    if (!account) return res.status(404).json({ message: 'Entry not found' });
    res.json({ success: true, account });
  } catch (e) { fail(res, e, 'removing entry'); }
});

module.exports = router;
