/**
 * server.js — Express application entry point
 *
 * This file boots the entire Tiltiva backend:
 *   1. Loads environment variables from .env
 *   2. Creates the Express app and applies middleware (CORS, JSON parsing)
 *   3. Mounts all API route groups under /api/...
 *   4. Registers HTML page routes so each URL returns the correct .html file
 *   5. Connects to MongoDB (local Docker in dev, Atlas in production)
 *   6. Starts listening on the configured PORT
 *
 * Run with:  npm start   (uses node)
 *            npm run dev (uses nodemon — auto-restarts on changes)
 *
 * Steps 5 and 6 only run when this file is started directly; `require('./server')`
 * returns the configured app without connecting or listening, which is how
 * tests/api.test.js runs it against a throwaway database.
 */

// Load PORT, MONGODB_URI, JWT_SECRET, ALLOWED_ORIGINS from the .env file
require("dotenv").config();

const express        = require("express");
const mongoose       = require("mongoose");
const cors           = require("cors");
const path           = require("path");
const helmet         = require("helmet");
const mongoSanitize  = require("express-mongo-sanitize");
const compression    = require("compression");
const fs             = require("fs");

// ── Route modules ──────────────────────────────────────────────────────────────
// Each module exports an Express Router that handles a specific resource group.
const authRoutes     = require("./routes/auth");     // /api/auth/*   — register, login, profile
const tradeRoutes    = require("./routes/trades");   // /api/trades/* — CRUD + stats
const goalRoutes     = require("./routes/goals");    // /api/goals/*  — CRUD + progress
const settingsRoutes = require("./routes/settings"); // /api/settings/* — setups, tags, rules
const propRoutes     = require("./routes/prop");     // /api/prop/*  — prop firm accounts, fees, payouts

const app  = express();
// Default to port 5000 if PORT is not set in .env
const PORT = process.env.PORT || 5000;

// ── Proxy trust (Render) ───────────────────────────────────────────────────────
// Render terminates SSL and forwards requests via an internal proxy.
// trust proxy: 1 tells Express to read the real client IP from the
// X-Forwarded-For header so rate limiters see the user's IP, not Render's.
app.set('trust proxy', 1);

// ── HTTPS redirect (Render) ───────────────────────────────────────────────────
// Render provides HTTPS automatically, but HTTP requests can still reach the app.
// This middleware redirects any plain-HTTP request to its HTTPS equivalent.
// req.secure uses the X-Forwarded-Proto header (reliable because trust proxy is on).
// Skipped in local development (NODE_ENV !== 'production') so http://localhost works.
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
});

// ── Security headers (Helmet) ─────────────────────────────────────────────────
// Sets ~12 HTTP response headers that defend against common browser-based attacks:
//   Content-Security-Policy  — restricts which scripts/styles/resources can load
//   X-Frame-Options           — prevents the page being embedded in an iframe (clickjacking)
//   X-Content-Type-Options    — stops browsers guessing MIME types (MIME sniffing)
//   Referrer-Policy           — controls how much URL info is sent in the Referer header
//   Strict-Transport-Security — tells browsers to always use HTTPS for this domain
// crossOriginResourcePolicy is set to "cross-origin" so the HTML files served by
// Express can still load assets from different origins without being blocked.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// ── CORS configuration ─────────────────────────────────────────────────────────
// ALLOWED_ORIGINS is a comma-separated list in .env, e.g. "http://localhost:5000,https://myapp.com".
// Requests with no Origin header (same-origin, curl, health checks) are always permitted.
// Entries are trimmed and lose any trailing "/", so "https://a.com/, https://b.com" still matches.
const cleanOrigin = (o) => String(o).trim().replace(/\/+$/, "").toLowerCase();
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || "http://localhost:5000").split(",").concat(process.env.APP_URL || "").map(cleanOrigin).filter(Boolean));

app.use(cors((req, done) => done(null, {
  // Called for every request — approve origins in the whitelist, block everything else.
  origin: (origin, callback) => {
    // No origin (curl, Render health checks), or the site's own pages: always allowed. CORS is about
    // other sites, and a typo in ALLOWED_ORIGINS must never lock our own login page out.
    let own = false;
    try { own = !!origin && new URL(origin).host === req.get("host"); } catch { /* not a URL: not ours */ }
    if (!origin || own || allowedOrigins.has(cleanOrigin(origin))) return callback(null, true);
    callback(new Error("Not allowed by CORS"));
  },
  // Required so that the browser sends cookies / Authorization headers cross-origin
  credentials: true
})));

// Parse incoming JSON request bodies so route handlers can access req.body.
// Chart uploads arrive as base64 JSON, so only that path gets a bigger limit
// (routes/trades.js still caps each decoded image at 2 MB).
app.use("/api/trades/:id/screenshots", express.json({ limit: "3mb" }));
app.use(express.json());

// Strip MongoDB operator keys (starting with $ or containing .) from req.body,
// req.query, and req.params before they reach any route handler.
// Prevents NoSQL injection attacks like { "email": { "$gt": "" } } being
// passed directly into Mongoose queries such as User.findOne({ email }).
// mongoSanitize() middleware crashes on Express 5 (req.query is a getter), so
// sanitize in place and shadow req.query with a sanitized copy instead.
app.use((req, res, next) => {
  ["body", "params", "headers"].forEach((key) => req[key] && mongoSanitize.sanitize(req[key]));
  Object.defineProperty(req, "query", { value: mongoSanitize.sanitize(req.query), writable: true });
  next();
});

// ── API Routes ─────────────────────────────────────────────────────────────────
// All data operations go through these routes.  The frontend calls these with
// an Authorization: Bearer <token> header for protected endpoints.
app.use("/api/auth",     authRoutes);     // Authentication & user management
app.use("/api/trades",   tradeRoutes);    // Trade CRUD & statistics
app.use("/api/goals",    goalRoutes);     // Goal CRUD & progress updates
app.use("/api/settings", settingsRoutes); // User customisation (models, tags)
app.use("/api/prop",     propRoutes);     // Prop firm accounts, expenses and payouts

// ── Static HTML serving ────────────────────────────────────────────────────────
// The frontend is plain HTML/CSS/JS — no React build step.  Express serves the
// HTML files directly from this folder.  CSS, images, and any other static
// assets in this directory are also served automatically via express.static.
const htmlDir = path.join(__dirname, "..", "Frontend");
// The landing page, read once in production and on every request while developing
let homeCache = null;
const homeHtml = () => (process.env.NODE_ENV === "production" && homeCache) || (homeCache = fs.readFileSync(path.join(htmlDir, "home.html"), "utf8"));

// Serve all files inside htmlDir as static assets (CSS, images, etc.)
// index: false — otherwise "/" serves index.html and the home.html route below never runs
// gzip every text response (pages, CSS, JS, JSON): trade lists shrink to about a tenth
app.use(compression());

// Files that never change between deploys (the chart library, icons, preview image) are
// cached for a week. Our own CSS and JS have no version in their names, so the browser
// re-checks them each time (a quick 304 when unchanged) and a deploy shows up at once.
app.use(express.static(htmlDir, {
  index: false,
  setHeaders: (res, file) => {
    const long = /[\\/]vendor[\\/]|\.(svg|png|jpg|webp|woff2?)$/.test(file);
    res.setHeader("Cache-Control", long ? "public, max-age=604800" : "no-cache");
  },
}));

// ── Page routes ────────────────────────────────────────────────────────────────
// Each route sends the matching .html file so users can navigate by URL.
// Without these, navigating to /dashboard would return 404 instead of the page.

// Landing page — shown to unauthenticated visitors
app.get("/", (req, res) => {
  // Link previews need absolute URLs, so the page's %APP_URL% placeholders are filled in here
  const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "").replace(/[^\w.:\/-]/g, "");   // a forged Host header can't break out of the attribute
  res.type("html").send(homeHtml().replaceAll("%APP_URL%", appUrl));
});

// Login page — email + password form that exchanges credentials for a JWT
app.get("/login", (req, res) => {
  res.sendFile(path.join(htmlDir, "login.html"));
});

// Registration page — collects name, email, password, trading experience
app.get("/register", (req, res) => {
  res.sendFile(path.join(htmlDir, "register.html"));
});

// Dashboard — main logged-in home showing stats and recent trades
app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(htmlDir, "dashboard.html"));
});

// Trade journal — full list of all trades with filters and CSV import/export
app.get("/trades", (req, res) => {
  res.sendFile(path.join(htmlDir, "trades.html"));
});

// New trade form — Notion-style form to log a single trade
app.get("/new-trade", (req, res) => {
  res.sendFile(path.join(htmlDir, "new-trade.html"));
});

// Analytics — charts (equity curve, drawdown, rolling P&L) and quant tables
app.get("/analytics", (req, res) => {
  res.sendFile(path.join(htmlDir, "analytics.html"));
});

// Calendar — monthly grid view showing wins, losses, and daily P&L
app.get("/calendar", (req, res) => {
  res.sendFile(path.join(htmlDir, "calendar.html"));
});

// Reports — generate and download CSV reports (performance, detailed, monthly, etc.)
app.get("/reports", (req, res) => {
  res.sendFile(path.join(htmlDir, "reports.html"));
});

// Goals — create, track, and update trading goals (profit, win rate, etc.)
app.get("/goals", (req, res) => {
  res.sendFile(path.join(htmlDir, "goals.html"));
});

// One trade as a page — trade.js reads the id from the URL and loads it from /api/trades
app.get("/trade/:id", (req, res) => {
  res.sendFile(path.join(htmlDir, "trade.html"));
});

// Settings — profile, password, notifications, preferences, account deletion
app.get("/settings", (req, res) => {
  res.sendFile(path.join(htmlDir, "settings.html"));
});

// Weekly review — last week's numbers, best/worst trades, mistakes and rules
app.get("/review", (req, res) => {
  res.sendFile(path.join(htmlDir, "review.html"));
});

// Browsers ask for /favicon.ico on their own; the icon is an SVG
app.get("/prop", (req, res) => {
  res.sendFile(path.join(htmlDir, "prop.html"));
});

app.get("/simulator", (req, res) => {
  res.sendFile(path.join(htmlDir, "simulator.html"));
});

app.get("/verify-email", (req, res) => {
  res.sendFile(path.join(htmlDir, "verify-email.html"));
});

app.get("/reset-password", (req, res) => {
  res.sendFile(path.join(htmlDir, "reset-password.html"));
});

app.get("/favicon.ico", (req, res) => res.redirect(301, "/favicon.svg"));

// Legal pages — linked from the home page footer and registration form
app.get("/terms",   (req, res) => res.sendFile(path.join(htmlDir, "terms.html")));
app.get("/privacy", (req, res) => res.sendFile(path.join(htmlDir, "privacy.html")));

// ── 404: unknown API routes get JSON, unknown pages get a proper page ──────────
app.use("/api", (req, res) => res.status(404).json({ message: "Not found" }));
app.use((req, res) => res.status(404).sendFile(path.join(htmlDir, "404.html")));

// ── Global error-handling middleware ───────────────────────────────────────────
// This runs AFTER all routes.  If any route calls next(err) or throws an
// unhandled error, Express passes it here and we return a 500 JSON response.
// In development the real error message is included; in production it is hidden.
app.use((err, req, res, next) => {
  // Body-parser errors carry their own status: 400 bad JSON, 413 too large
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err.stack);
  res.status(status).json({
    message: status === 413 ? 'That upload is too large.' : status === 400 ? 'Bad request.' : 'Something went wrong!',
    // Only expose the raw error text during local development to avoid leaking internals
    error: process.env.NODE_ENV === 'development' ? err.message : {}
  });
});

// ── Start (only when run directly, not when required by tests) ─────────────────
if (require.main === module) {
  // ── MongoDB connection ────────────────────────────────────────────────────
  // Mongoose connects to the Atlas cluster defined in MONGODB_URI.
  // serverSelectionTimeoutMS: how long to wait when finding a server (5 s).
  // socketTimeoutMS: how long to wait for a query response (45 s).
  const MONGODB_URI = process.env.MONGODB_URI;

  mongoose.connect(MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
  })
    .then(() => {
      console.log("✅ MongoDB connected");
      console.log(`📊 Database: ${mongoose.connection.name}`);
    })
    .catch(err => {
      // If the initial connection fails (bad URI, network issues), log the error
      // and exit the process — the server cannot function without the database.
      console.error("❌ MongoDB connection error:", err.message);
      process.exit(1);
    });

  // ── Mongoose connection event listeners ────────────────────────────────────────
  // These fire throughout the lifetime of the process, not just on startup.

  // Fired each time Mongoose successfully opens a connection to Atlas
  mongoose.connection.on('connected', () => {
    console.log('🔗 Mongoose connected');
  });

  // Fired if a connection-level error occurs while the app is running
  mongoose.connection.on('error', (err) => {
    console.error('❌ Mongoose connection error:', err);
  });

  // Fired when Mongoose loses its connection (network interruption, Atlas restart, etc.)
  mongoose.connection.on('disconnected', () => {
    console.log('🔌 Mongoose disconnected');
  });

  // ── Graceful shutdown ──────────────────────────────────────────────────────────
  // When the process receives SIGINT (Ctrl+C in the terminal), close the
  // MongoDB connection cleanly before exiting so no in-flight operations are lost.
  process.on('SIGINT', async () => {
    await mongoose.connection.close();
    console.log('👋 MongoDB connection closed through app termination');
    process.exit(0);
  });

  // ── Start listening ────────────────────────────────────────────────────────────
  // Begin accepting HTTP requests.  PORT comes from .env (default 5000).
  app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📁 HTML files location: ${htmlDir}`);
    console.log(`🌐 Visit: http://localhost:${PORT}`);
  });
}

module.exports = app;
