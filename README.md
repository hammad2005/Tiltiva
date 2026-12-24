# Tiltiva

A free trading journal for prop firm traders. Log trades, see what your own history says about each setup, session, emotion and mistake, track prop accounts with their fees and payouts, and test whether your risk would pass a firm's rules.

Live at **https://tiltiva.onrender.com**.

## What's in it

- **Journal**: one page per trade, with setup, session, mistakes and rules broken from your own lists, plus emotions, confidence, plan prices and chart screenshots.
- **Dashboard, calendar, analytics, weekly review, reports**: your P&L, win rate and what each setup, emotion or mistake really costs.
- **Prop firms**: accounts, fees, resets and payouts. Trades on an evaluation account are kept apart from your real P&L.
- **Simulator**: a Monte Carlo test that replays your own trading days 2,000 times against a firm's drawdown and target.
- **Goals**, dark mode, CSV import and export, recovery codes for password resets.

## Stack

Node + Express 5, MongoDB with Mongoose, JWT auth. The frontend is plain HTML, CSS and JavaScript served by Express: no build step.

```
Backend/    server, API routes, models, tests, scripts
Frontend/   the pages (*.html), css/, js/
```

## Run it locally

You need Node 20+ and MongoDB. A local MongoDB in Docker is the easiest:

```bash
docker run -d --name tradenotion-mongo -p 27017:27017 --restart unless-stopped mongo
cd Backend
npm install
```

Create `Backend/.env`:

```
MONGODB_URI=mongodb://localhost:27017/tiltiva
JWT_SECRET=any-long-random-string
```

Then `npm run dev` and open http://localhost:5000.

| Command | What it does |
|---|---|
| `npm run dev` | Server with auto-reload |
| `npm test` | API and simulator tests, on a separate `tiltiva_test` database |
| `npm run seed:demo` | Builds a read-only demo account (demo@example.com / demo1234) with four months of sample trades |

## Settings

| Variable | |
|---|---|
| `MONGODB_URI` | MongoDB connection string, including the database name |
| `JWT_SECRET` | Signs login tokens. Required: the server won't start without it |
| `NODE_ENV` | `production` on the live server (forces HTTPS) |
| `APP_URL` | The site's public address, for links in emails and previews |
| `ALLOWED_ORIGINS` | Other sites allowed to call the API, comma-separated. The site itself is always allowed |
| `RESEND_API_KEY`, `MAIL_FROM` | Email through Resend. Without a key in production, sign-up skips email confirmation and recovery codes handle password resets |
| `SIGNUPS_OPEN` | Set to `false` to close sign-ups |
| `PORT` | Defaults to 5000 |

## Deploy

Render web service from this repo: build `cd Backend && npm ci`, start `cd Backend && npm start`, with the settings above in its environment. The database is MongoDB Atlas.
