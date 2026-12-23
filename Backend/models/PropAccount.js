/**
 * models/PropAccount.js — one prop firm account and the money that went in and out of it.
 *
 * Kept separate from the trading journal on purpose: this is the business side
 * (evaluation fees, resets, payouts), not individual trades.
 *
 *   kind    futures (trailing drawdown) or cfd (fixed drawdown + daily limit); optional
 *   stage   evaluation → funded once passed
 *   status  active, passed, failed or closed
 *   entries fee / reset / activation / data / other (money out) and payout (money in)
 */

const mongoose = require('mongoose');

const ENTRY_TYPES = ['fee', 'reset', 'activation', 'data', 'other', 'payout'];

const entrySchema = new mongoose.Schema({
  type:   { type: String, enum: ENTRY_TYPES, required: true },
  amount: { type: Number, required: true, min: 0, max: 10000000 },   // always positive; the type says which way it went
  date:   { type: Date, required: true },
  note:   { type: String, trim: true, maxlength: 200 },
});

const propAccountSchema = new mongoose.Schema({
  user:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  firm:      { type: String, required: [true, 'Firm name is required'], trim: true, maxlength: 80 },
  label:     { type: String, trim: true, maxlength: 80 },                // e.g. the account number or a nickname
  size:      { type: Number, min: 0, max: 100000000 },                   // starting balance, e.g. 50000
  kind:      { type: String, enum: ['futures', 'cfd', null], default: null },
  stage:     { type: String, enum: ['evaluation', 'funded'], default: 'evaluation' },
  status:    { type: String, enum: ['active', 'passed', 'failed', 'closed'], default: 'active' },
  startDate: { type: Date },
  notes:     { type: String, trim: true, maxlength: 500 },
  entries:   { type: [entrySchema], validate: [(a) => a.length <= 500, 'Too many entries on one account'] },
}, { timestamps: true });

module.exports = mongoose.model('PropAccount', propAccountSchema);
module.exports.ENTRY_TYPES = ENTRY_TYPES;
