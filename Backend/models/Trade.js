/**
 * models/Trade.js — Mongoose schema and model for a single trade entry
 *
 * A Trade document captures everything about one trading event:
 *   - What was traded (symbol, direction, session, strategy)
 *   - Execution details (entry/exit prices, share count)
 *   - Outcome (P&L, result — win/loss/breakeven)
 *   - Risk management (stop-loss, take-profit, risk amount, R:R ratio)
 *   - Psychology (confidence level, emotion before/after)
 *   - Post-trade review (mistake tags, what went right/wrong)
 *   - Market context (market condition)
 *
 * A pre-save hook derives the win/loss/breakeven result from the P&L the
 * user entered, so those fields are always consistent.
 *
 * Three indexes are created for the most common query patterns so MongoDB
 * does not need to do full-collection scans when filtering a user's trades.
 *
 * The model is exported as "Trade" → collection "trades" in MongoDB.
 */

const mongoose = require('mongoose');

const tradeSchema = new mongoose.Schema({

  // ── Ownership ────────────────────────────────────────────────────────────────

  // References the User document that owns this trade.
  // Every query filters by this field so users can only see their own trades.
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  // ── Basic trade information ───────────────────────────────────────────────────

  // The ticker or instrument symbol, e.g. "NQ", "AAPL", "GBPUSD".
  // Stored in uppercase so "aapl" and "AAPL" are treated as the same symbol.
  symbol: {
    type: String,
    maxlength: [20, 'Symbols are 20 characters at most'],
    required: [true, 'Please provide a symbol'],
    uppercase: true,
    trim: true
  },

  // The date (and optionally time) when the trade was taken.
  // Stored as UTC midnight so calendar grouping by day is reliable.
  date: {
    type: Date,
    // No trades before 1990 or in the future (two days of slack for time zones)
    validate: { validator: (d) => d >= new Date('1990-01-01') && d <= new Date(Date.now() + 2 * 864e5), message: 'Pick a date between 1990 and today' },
    required: true,
    default: Date.now
  },

  // Optional human-readable day label selected by the user, e.g. "Monday".
  // Lets the user override the auto-detected day of the week.
  tradingDay: {
    type: String,
    maxlength: 20,
    default: null
  },

  // ── Direction ────────────────────────────────────────────────────────────────

  // Whether the trade was a buy (long) or sell-short (short).
  // P&L is calculated differently depending on direction (see pre-save hook).
  direction: {
    type: String,
    required: true,
    enum: ['long', 'short']
  },

  // ── Session ──────────────────────────────────────────────────────────────────

  // The market session during which the trade was active, in the user's own words
  // (their list lives in UserSettings.sessions). Older trades hold keys like "morning".
  session: {
    type: String,
    maxlength: [40, 'Session names are 40 characters at most'],
    default: null
  },

  // ── Strategy / model ─────────────────────────────────────────────────────────

  // The trading strategy used, e.g. "Breakout", "ORB", or a custom strategy
  // the user added via the Settings page.  Free-text so users can enter anything.
  model: {
    type: String,
    maxlength: [80, 'Setup names are 80 characters at most'],
    default: null
  },

  // ── Execution prices ─────────────────────────────────────────────────────────

  // Price at which the position was opened.
  entryPrice: {
    type: Number,
    min: [-1e9, 'That price is too large'],
    max: [1e9, 'That price is too large']
  },

  // Price at which the position was closed.
  exitPrice: {
    type: Number,
    min: [-1e9, 'That price is too large'],
    max: [1e9, 'That price is too large']
  },

  // Number of shares, contracts, or units traded.
  shares: {
    type: Number,
    min: [0, 'Size can\'t be negative'],
    max: [1e9, 'That size is too large'],
    default: null
  },

  // ── P&L ──────────────────────────────────────────────────────────────────────

  // Net profit or loss on this trade in the user's chosen currency.
  // Positive = profit, negative = loss.
  profitLoss: {
    type: Number,
    min: [-1e8, 'That P&L is too large'],
    max: [1e8, 'That P&L is too large'],
    required: true
  },

  // Running total of all P&L up to and including this trade (not auto-updated;
  // kept for historical reference if the client ever needs a quick cumulative value).
  cumulativePL: {
    type: Number,
    default: 0
  },

  // ── Risk management ──────────────────────────────────────────────────────────

  // Risk-to-reward ratio as a human-readable string, e.g. "1:2.5".
  // Entered manually by the user — not calculated automatically.
  riskRewardRatio: {
    type: String,
    maxlength: [20, 'R:R is 20 characters at most'],
    default: null
  },

  // Price level at which the trade would be automatically closed to cap losses.
  stopLoss: {
    type: Number,
    min: [-1e9, 'That price is too large'],
    max: [1e9, 'That price is too large']
  },

  // Price level at which the user planned to take profits.
  takeProfit: {
    type: Number,
    min: [-1e9, 'That price is too large'],
    max: [1e9, 'That price is too large']
  },

  // The prop firm account the trade was taken in (optional). The simulator can replay
  // one account's trades; deleting the account unlinks its trades (routes/prop.js).
  // Logged on an evaluation account: practice money, kept out of money totals (shown apart).
  // Set by the server from the account's stage when the trade is linked, and kept after the
  // account is funded, so eval profits never turn into real ones.
  isEval: { type: Boolean, default: false },

  propAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'PropAccount', default: null },

  // Dollar amount the user was willing to risk on this trade (i.e. the "1R" value).
  riskAmount: {
    type: Number,
    min: [0, 'Risk can\'t be negative'],
    max: [1e8, 'That risk is too large']
  },

  // ── Outcome ──────────────────────────────────────────────────────────────────

  // Win, loss, or breakeven — determined automatically from profitLoss in the
  // pre-save hook, so this field is always consistent with the P&L value.
  result: {
    type: String,
    enum: ['win', 'loss', 'breakeven'],
    required: true
  },

  // ── Psychology ───────────────────────────────────────────────────────────────

  // How confident the user felt before entering, on a scale of 1 (very unsure) to 10 (very sure).
  confidenceLevel: {
    type: Number,
    min: 1,
    max: 10,
    default: null
  },

  // Emotional state just BEFORE entering the trade.
  // Tracking pre-trade emotions helps identify patterns (e.g. "I lose when I trade impulsively").
  emotionBefore: {
    type: String,
    enum: ['confident', 'anxious', 'excited', 'fearful', 'calm', 'greedy', 'disciplined', 'impulsive', 'neutral'],
    default: null
  },

  // Emotional state just AFTER the trade closed.
  // Comparing before/after helps the user understand how outcomes affect their mindset.
  emotionAfter: {
    type: String,
    enum: ['satisfied', 'disappointed', 'regretful', 'proud', 'frustrated', 'relieved', 'angry', 'neutral'],
    default: null
  },

  // ── Post-trade review ─────────────────────────────────────────────────────────

  // Array of short mistake labels, e.g. ["early entry", "broke rules"].
  // Users can create their own custom tags in Settings and reuse them here.
  mistakeTag: [{
    type: String
  }],

  // Which of the user's own rules (UserSettings.rules) this trade broke.
  // Empty means every rule was followed.
  brokenRules: [{
    type: String
  }],

  // Free-text notes on what the user executed well during this trade.
  whatWentRight: {
    type: String,
    maxlength: 2000
  },

  // Free-text notes on what the user could have done better.
  whatWentWrongI: {
    type: String,
    maxlength: 2000
  },

  // ── Pre-trade / post-trade notes ──────────────────────────────────────────────

  // Thoughts written BEFORE entering the trade (thesis, planned entry, risk).
  preTradeNotes: {
    type: String,
    maxlength: 2000
  },

  // Thoughts written AFTER the trade (outcome review, lessons learned).
  postTradeNotes: {
    type: String,
    maxlength: 2000
  },

  // ── Market context ────────────────────────────────────────────────────────────

  // Describes the broader market environment during the trade.
  // Useful for spotting which conditions suit the user's strategies.
  marketCondition: {
    type: String,
    enum: ['trending', 'ranging', 'volatile', 'calm']
  },

  // ── Media ─────────────────────────────────────────────────────────────────────

  // Ids of this trade's chart images (models/Screenshot.js holds the bytes),
  // kept here so the trade list can show a count without loading any image.
  screenshots: [{
    type: String
  }],

  // Additional free-form labels for flexible filtering (e.g. "earnings play", "FOMC day").
  tags: [{
    type: String
  }]

}, {
  // Automatically maintain createdAt (when the trade was logged) and
  // updatedAt (when it was last edited) timestamps.
  timestamps: true
});

// ── Pre-save hook — derive result from P&L ────────────────────────────────────
// P&L is always what the user typed: entry/exit × size is wrong for futures and
// forex (contract multipliers, pip values), so prices are stored for reference only.
tradeSchema.pre('save', function() {
  if (this.profitLoss > 0) {
    this.result = 'win';
  } else if (this.profitLoss < 0) {
    this.result = 'loss';
  } else {
    this.result = 'breakeven';
  }
});

// ── Database indexes ───────────────────────────────────────────────────────────
// Compound indexes on (user, <field>) cover the most common query patterns.
// Without these, MongoDB would scan every trade document to find a user's trades.

// Used when listing all trades for a user in date order (the default view)
tradeSchema.index({ user: 1, date: -1 });

// Used when filtering by symbol (e.g. "show me all NQ trades")
tradeSchema.index({ user: 1, symbol: 1 });

// Used when filtering by outcome (e.g. "show me only losses")
tradeSchema.index({ user: 1, result: 1 });

module.exports = mongoose.model('Trade', tradeSchema);
