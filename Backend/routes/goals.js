/**
 * routes/goals.js — Goal CRUD and progress-tracking API endpoints
 *
 * All routes are mounted under /api/goals in server.js.
 * Every route is protected — router.use(protect) at the top enforces this.
 *
 * Routes:
 *   GET    /api/goals              — Return all goals for the user (newest first)
 *   GET    /api/goals/:id          — Return a single goal by its MongoDB _id
 *   POST   /api/goals              — Create a new goal
 *   PUT    /api/goals/:id          — Replace/update a goal's fields
 *   DELETE /api/goals/:id          — Permanently delete a goal
 *   PATCH  /api/goals/:id/progress — Update currentValue; auto-completes the goal
 *                                    if currentValue reaches targetValue
 *
 * All queries filter by { user: req.user._id } so users can only access
 * their own goals.
 *
 * Goals with autoTrack (profit, winRate, consistency) are recalculated from the
 * user's trades whenever goals are read, so the dashboard and Goals page always
 * agree with the journal. See syncGoals() below.
 */

const express     = require('express');
const router      = express.Router();
const Goal        = require('../models/Goal');
const Trade       = require('../models/Trade');
const { protect } = require('../middleware/auth');
const { friendly } = require('../utils/errors');

// Require a valid JWT for every route in this file
router.use(protect);

// Fields a client may set; anything else in the body (user, milestones, _id…) is ignored
const EDITABLE = ['title', 'description', 'type', 'targetValue', 'currentValue', 'unit', 'targetDate', 'startDate', 'status', 'autoTrack'];
const pickEditable = (body) => Object.fromEntries(EDITABLE.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

// ── Journal tracking ───────────────────────────────────────────────────────────
const AUTO_TYPES = ['profit', 'winRate', 'consistency'];
const utcDay = (d) => { const x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); };

/**
 * A goal's value from a list of trades, or null when it can't be measured yet.
 *   profit      — net P&L, eval trades left out (practice money, as on every money total)
 *   winRate     — % of trades won, evals included (it measures trading, not money)
 *   consistency — days whose real trades summed to more than zero
 */
function goalValue(type, trades) {
  if (type === 'profit') return Math.round(trades.reduce((s, t) => s + (t.isEval ? 0 : t.profitLoss), 0) * 100) / 100;
  if (type === 'winRate') {
    if (!trades.length) return null;
    return Math.round((trades.filter((t) => t.result === 'win').length / trades.length) * 1000) / 10;
  }
  if (type === 'consistency') {
    const days = {};
    trades.forEach((t) => { if (t.isEval) return; const k = t.date.toISOString().slice(0, 10); days[k] = (days[k] || 0) + t.profitLoss; });
    return Object.values(days).filter((v) => v > 0).length;
  }
  return null;
}

// Bring every active autoTrack goal up to date with the journal; saves only what changed
async function syncGoals(userId, goals) {
  const auto = goals.filter((g) => g.autoTrack && g.status === 'active' && AUTO_TYPES.includes(g.type));
  if (!auto.length) return;
  const from = new Date(Math.min(...auto.map((g) => utcDay(g.startDate || g.createdAt).getTime())));
  const trades = await Trade.find({ user: userId, date: { $gte: from } }, 'date profitLoss result isEval').lean();
  for (const g of auto) {
    const start = utcDay(g.startDate || g.createdAt);
    const end = g.targetDate ? utcDay(g.targetDate).getTime() + 864e5 : Infinity;   // the whole target day counts
    const value = goalValue(g.type, trades.filter((t) => t.date >= start && t.date.getTime() < end));
    if (value == null || value === g.currentValue) continue;
    g.currentValue = value;
    g.milestones.push({ value, date: Date.now(), note: 'From journal' });
    if (value >= g.targetValue) { g.status = 'completed'; g.completedDate = Date.now(); }
    await g.save();
  }
}

// ── GET /api/goals ─────────────────────────────────────────────────────────────
/**
 * Return every goal belonging to the logged-in user.
 * Results are sorted so the most recently created goal appears first,
 * which matches the order they are displayed on the Goals page.
 *
 * Response: 200 { success, count, goals: [...] }
 */
router.get('/', async (req, res) => {
  try {
    // createdAt: -1 → descending order (newest first)
    const goals = await Goal.find({ user: req.user._id }).sort({ createdAt: -1 });
    await syncGoals(req.user._id, goals);

    res.json({ success: true, count: goals.length, goals });
  } catch (error) {
    console.error('Error fetching goals:', error);
    res.status(500).json({ message: 'Error fetching goals' });
  }
});

// ── GET /api/goals/:id ─────────────────────────────────────────────────────────
/**
 * Return a single goal identified by its MongoDB _id.
 *
 * The ownership check ({ user: req.user._id }) in the query means a user
 * cannot read another user's goal even if they know its ID.
 *
 * Response: 200 { success, goal }
 * Errors:   404 if the goal doesn't exist or belongs to a different user
 */
router.get('/:id', async (req, res) => {
  try {
    const goal = await Goal.findOne({
      _id:  req.params.id,   // The MongoDB ObjectId from the URL
      user: req.user._id     // Ownership check — only return if it belongs to this user
    });

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    await syncGoals(req.user._id, [goal]);
    res.json({ success: true, goal });
  } catch (error) {
    console.error('Error fetching goal:', error);
    res.status(500).json({ message: 'Error fetching goal' });
  }
});

// ── POST /api/goals ────────────────────────────────────────────────────────────
/**
 * Create a new goal for the logged-in user.
 *
 * The request body should contain the fields defined on the Goal schema:
 *   title, type, targetValue, unit, targetDate (optional), description (optional)
 *
 * The user field is injected server-side from the JWT — the client never sends it.
 * This prevents a user from creating a goal for a different account.
 *
 * Request body: { title, type, targetValue, unit, targetDate?, description? }
 * Response: 201 { success, goal }
 */
router.post('/', async (req, res) => {
  try {
    // Spread the request body and override the user field with the authenticated user's ID
    const goalData = {
      ...pickEditable(req.body),
      user: req.user._id  // Always use the ID from the verified JWT, never trust the client
    };

    if (await Goal.countDocuments({ user: req.user._id }) >= 100) return res.status(400).json({ message: 'You can have up to 100 goals.' });
    const goal = await Goal.create(goalData);
    await syncGoals(req.user._id, [goal]);   // an autoTrack goal starts at its real value

    res.status(201).json({ success: true, goal });
  } catch (error) {
    console.error('Error creating goal:', error);
    res.status(error.name === 'ValidationError' ? 400 : 500).json({ message: friendly(error, 'Could not save the goal. Check the fields and try again.') });
  }
});

// ── PUT /api/goals/:id ─────────────────────────────────────────────────────────
/**
 * Update an existing goal's fields.
 *
 * First verifies ownership with a findOne — if the goal doesn't exist or
 * belongs to a different user, returns 404 before attempting any update.
 * This two-step approach is slightly safer than passing the user filter directly
 * into findByIdAndUpdate because it gives an explicit ownership error.
 *
 * runValidators: true — re-runs schema validation so enum values and required
 * fields are checked against any new values being set.
 *
 * Request body: any subset of the Goal schema fields
 * Response: 200 { success, goal }
 * Errors:   404 if goal not found or not owned by the user
 */
router.put('/:id', async (req, res) => {
  try {
    // Step 1: Verify the goal exists and belongs to this user
    let goal = await Goal.findOne({ _id: req.params.id, user: req.user._id });

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    // Step 2: Apply the update — { new: true } returns the updated document
    goal = await Goal.findByIdAndUpdate(
      req.params.id,
      pickEditable(req.body),
      { new: true, runValidators: true }
    );
    await syncGoals(req.user._id, [goal]);

    res.json({ success: true, goal });
  } catch (error) {
    console.error('Error updating goal:', error);
    res.status(error.name === 'ValidationError' ? 400 : 500).json({ message: friendly(error, 'Could not save the goal. Check the fields and try again.') });
  }
});

// ── DELETE /api/goals/:id ──────────────────────────────────────────────────────
/**
 * Permanently delete a single goal.
 *
 * The ownership check ensures a user cannot delete another user's goal.
 * goal.deleteOne() is called on the document instance rather than
 * Goal.findByIdAndDelete() so the ownership check in the findOne above
 * is guaranteed to have run first.
 *
 * Response: 200 { success, message }
 * Errors:   404 if the goal doesn't exist or belongs to a different user
 */
router.delete('/:id', async (req, res) => {
  try {
    // Verify ownership before deleting
    const goal = await Goal.findOne({ _id: req.params.id, user: req.user._id });

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    // Delete via the document instance — slightly more semantic than findByIdAndDelete
    await goal.deleteOne();

    res.json({ success: true, message: 'Goal deleted' });
  } catch (error) {
    console.error('Error deleting goal:', error);
    res.status(500).json({ message: 'Error deleting goal' });
  }
});

// ── PATCH /api/goals/:id/progress ─────────────────────────────────────────────
/**
 * Update the currentValue of a goal and optionally mark it as completed.
 *
 * This is a PATCH (partial update) rather than PUT because only the progress
 * value is being changed — not the goal's title, type, or target.
 *
 * Behaviour:
 *   1. Sets goal.currentValue to the submitted value.
 *   2. If currentValue >= targetValue and the goal isn't already completed,
 *      sets status to 'completed' and records the completion date.
 *   3. Appends a milestone entry to the milestones array so the history of
 *      progress updates is preserved.
 *
 * Request body: { currentValue: number }
 * Response: 200 { success, goal }
 * Errors:   404 if goal not found or not owned by the user
 */
router.patch('/:id/progress', async (req, res) => {
  try {
    const { currentValue } = req.body;

    // Ownership check before updating
    const goal = await Goal.findOne({ _id: req.params.id, user: req.user._id });

    if (!goal) {
      return res.status(404).json({ message: 'Goal not found' });
    }

    // Record the new progress value
    goal.currentValue = currentValue;

    // Reaching the target completes a goal. A max-drawdown goal is a limit, so reaching it fails it instead
    if (currentValue >= goal.targetValue && goal.status === 'active') {
      goal.status = goal.type === 'drawdown' ? 'failed' : 'completed';
      if (goal.type !== 'drawdown') goal.completedDate = Date.now();
    }

    // Append a milestone so the user can later review how their progress changed over time
    goal.milestones.push({
      value: currentValue,
      date:  Date.now()
      // note is optional — not included here but can be added via a PUT update
    });

    await goal.save();

    res.json({ success: true, goal });
  } catch (error) {
    console.error('Error updating progress:', error);
    res.status(500).json({ message: 'Error updating progress' });
  }
});

module.exports = router;
