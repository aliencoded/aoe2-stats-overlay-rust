# Telemetry Worker (Cloudflare Workers + D1)

Counts **active installs** of AoE2 Insta Scout. The app pings `POST /check` on
boot (only when the in-app telemetry toggle is ON), which logs one anonymous
row per install per day and returns the newest release version (so this one
request also drives the update banner).

This Worker only accepts pings; it never returns metrics. The maintainer reads the
totals through a separate, login-protected Worker that is not part of this repo.

**What's collected:** a random per-install UUID, the app version, and `"win"`.
**Never collected:** Steam ID, profile, player name, match data, IP-as-identity.
`/check` is rate-limited per IP (10/min); the IP is only a short-lived counter key and is not stored.

## One-time deploy

```sh
cd telemetry
npm i -g wrangler            # or use: npx wrangler ...

wrangler login

# 1. Create the D1 database, then paste the printed database_id into wrangler.toml
wrangler d1 create insta-scout-telemetry

# 2. Create the table (remote = production D1)
wrangler d1 execute insta-scout-telemetry --remote --file schema.sql

# 3. Deploy — note the printed URL, e.g. https://insta-scout-telemetry.<you>.workers.dev
wrangler deploy
```

## Wire the app

Put the deployed URL into `src/main.js`:

```js
const TELEMETRY_URL = 'https://insta-scout-telemetry.<you>.workers.dev';
```

Leave it `''` and the app always uses the GitHub API directly (no telemetry) —
safe default until you've deployed.

## Read your numbers

Query the D1 database directly:

```sh
wrangler d1 execute insta-scout-telemetry --remote \
  --command "SELECT day, COUNT(DISTINCT id) FROM pings GROUP BY day ORDER BY day DESC LIMIT 30"
```

## Free-tier headroom

Workers 100k req/day; D1 100k writes/day, 5M reads/day. One write per
install/day means tens of thousands of daily actives fit free. The GitHub
`latest` lookup is cached 1h via the Workers Cache API.
