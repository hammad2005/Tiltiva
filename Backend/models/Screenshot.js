/**
 * models/Screenshot.js — one chart image attached to a trade
 *
 * Images live in MongoDB rather than on disk: Render's disk is wiped on every
 * deploy, and this needs no extra storage service. The browser resizes images
 * before upload and routes/trades.js caps size and count, so documents stay small.
 * Trade.screenshots keeps the ids so lists can show a count without loading bytes.
 */

const mongoose = require('mongoose');

const screenshotSchema = new mongoose.Schema({
  user:  { type: mongoose.Schema.Types.ObjectId, ref: 'User',  required: true },
  trade: { type: mongoose.Schema.Types.ObjectId, ref: 'Trade', required: true },
  mime:  { type: String, enum: ['image/png', 'image/jpeg', 'image/webp'], required: true },
  data:  { type: Buffer, required: true },
  size:  { type: Number, required: true }   // bytes, so listing never has to load data
}, { timestamps: true });

screenshotSchema.index({ user: 1, trade: 1 });

module.exports = mongoose.model('Screenshot', screenshotSchema);
