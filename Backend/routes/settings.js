/**
 * routes/settings.js — the user's playbook: setups, mistake tags and personal rules
 *
 * All routes are mounted under /api/settings and protected by JWT.
 *
 * Routes:
 *   GET    /api/settings                       — The user's lists (created empty on first visit)
 *   POST   /api/settings/models                — Add a setup (kept for the New trade form)
 *   POST   /api/settings/items                 — Add a name to a list            { kind, name }
 *   PUT    /api/settings/items                 — Rename / merge, across trades   { kind, from, to }
 *   DELETE /api/settings/items?kind=&name=     — Remove from the list and from every trade
 *
 * kind is one of:
 *   setup   → UserSettings.customModels       ↔ Trade.model        (one per trade)
 *   mistake → UserSettings.customMistakeTags  ↔ Trade.mistakeTag   (array)
 *   rule    → UserSettings.rules              ↔ Trade.brokenRules  (array)
 *   session → UserSettings.sessions           ↔ Trade.session      (one per trade)
 *
 * Renaming to a name that already exists merges the two: every trade ends up with
 * the surviving name once, so a typo like "ORB breakuot" can be folded into "ORB breakout".
 */

const express      = require('express');
const router       = express.Router();
const UserSettings = require('../models/UserSettings');
const Trade        = require('../models/Trade');
const { protect }  = require('../middleware/auth');

router.use(protect);

const KINDS = {
  setup:   { list: 'customModels',      field: 'model',       array: false },
  mistake: { list: 'customMistakeTags', field: 'mistakeTag',  array: true },
  rule:    { list: 'rules',             field: 'brokenRules', array: true },
  session: { list: 'sessions',          field: 'session',     array: false, max: 40 },
};
const MAX_NAME = 80, MAX_ITEMS = 200;   // per list
const KIND_NAMES = 'setup, mistake, rule or session';

// A trimmed name of 1–max characters (80, sessions 40), or null
function cleanName(v, max = MAX_NAME) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= max ? s : null;
}

async function settingsFor(userId) {
  return (await UserSettings.findOne({ user: userId }))
    || UserSettings.create({ user: userId, customModels: [], customMistakeTags: [], rules: [] });
}

// ── GET /api/settings ──────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    res.json({ success: true, settings: await settingsFor(req.user._id) });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching settings' });
  }
});

// ── POST /api/settings/items ───────────────────────────────────────────────────
async function addItem(userId, kind, rawName) {
  const k = KINDS[kind], name = k && cleanName(rawName, k.max);
  if (!k || !name) return null;
  const settings = await settingsFor(userId);
  if (!settings[k.list].includes(name)) {
    if (settings[k.list].length >= MAX_ITEMS) return 'full';
    settings[k.list].push(name);
    await settings.save();
  }
  return settings;
}

router.post('/items', async (req, res) => {
  try {
    const settings = await addItem(req.user._id, req.body.kind, req.body.name);
    if (settings === 'full') return res.status(400).json({ message: `That list is full (${MAX_ITEMS}). Remove some in Settings first.` });
    if (!settings) return res.status(400).json({ message: `kind must be ${KIND_NAMES}, and the name 1–${MAX_NAME} characters (sessions 40)` });
    res.json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ message: 'Error adding item' });
  }
});

// Kept for the New trade form's "add a new setup" button
router.post('/models', async (req, res) => {
  try {
    const settings = await addItem(req.user._id, 'setup', req.body.model);
    if (!settings || settings === 'full') return res.status(400).json({ message: `Setup name must be 1–${MAX_NAME} characters, at most ${MAX_ITEMS} setups` });
    res.json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ message: 'Error adding setup' });
  }
});

// ── PUT /api/settings/items — rename or merge ──────────────────────────────────
router.put('/items', async (req, res) => {
  try {
    const k = KINDS[req.body.kind], from = cleanName(req.body.from), to = k && cleanName(req.body.to, k.max);
    if (!k || !from || !to) return res.status(400).json({ message: `kind must be ${KIND_NAMES}, and both names 1–${MAX_NAME} characters (sessions 40)` });
    const user = req.user._id;
    let changed = 0;

    if (from !== to) {
      if (k.array) {
        // Trades that already carry the new name just lose the old one (no duplicates)...
        await Trade.updateMany({ user, [k.field]: { $all: [from, to] } }, { $pull: { [k.field]: from } });
        // ...the rest get the old name swapped in place
        changed = (await Trade.updateMany({ user, [k.field]: from }, { $set: { [`${k.field}.$`]: to } })).modifiedCount;
      } else {
        changed = (await Trade.updateMany({ user, [k.field]: from }, { $set: { [k.field]: to } })).modifiedCount;
      }
    }

    const settings = await settingsFor(user);
    settings[k.list] = [...new Set(settings[k.list].map((n) => (n === from ? to : n)).concat(to))];
    await settings.save();
    res.json({ success: true, settings, trades: changed });
  } catch (error) {
    res.status(500).json({ message: 'Error renaming item' });
  }
});

// ── DELETE /api/settings/items?kind=&name= ─────────────────────────────────────
router.delete('/items', async (req, res) => {
  try {
    const k = KINDS[req.query.kind], name = cleanName(req.query.name);
    if (!k || !name) return res.status(400).json({ message: 'kind and name are required' });
    const user = req.user._id;
    const update = k.array ? { $pull: { [k.field]: name } } : { $set: { [k.field]: null } };
    const changed = (await Trade.updateMany({ user, [k.field]: name }, update)).modifiedCount;

    const settings = await settingsFor(user);
    settings[k.list] = settings[k.list].filter((n) => n !== name);
    await settings.save();
    res.json({ success: true, settings, trades: changed });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting item' });
  }
});

module.exports = router;
