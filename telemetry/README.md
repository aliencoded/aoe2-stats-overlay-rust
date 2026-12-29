# Telemetry Worker (Cloudflare Workers + D1)

Counts **active installs** of AoE2 Insta Scout. The app pings `POST /check` on
boot (only when the in-app telemetry toggle is ON), which logs one anonymous
row per install per day and returns the newest release version (so this one
request also drives the update banner).

Two Workers share one D1 database:

| Worker | Folder | Who can use it |
|---|---|---|
| `insta-scout-telemetry` | `telemetry/` | Public. `POST /check` only; never returns metrics |
| `insta-scout-dashboard` | `telemetry/dashboard/` | Owner only, via Cloudflare Access login |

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

## Deploy the dashboard

The dashboard answers `403 forbidden` until both Access and `OWNER_EMAIL` are
set, so deploying it first never exposes metrics.

```sh
cd telemetry/dashboard
wrangler deploy
wrangler secret put OWNER_EMAIL     # the email you will log in with
```

Then in the Cloudflare dashboard (Zero Trust must be enabled on the account;
the Free plan is enough):

1. **Workers & Pages > insta-scout-dashboard > Security** (first time: **Set up Zero Trust**)
2. **Protect this Worker behind Access**, scope **All traffic**
3. Policy: **Cloudflare account** (only members of your account can sign in)
4. **Apply Access**

Do NOT use **Protect all Workers**: that would also put a login in front of
`/check` and break the app's pings and update checks.

Check it: the URL in a private window must show a login page, not metrics.

### Moving from the old token dashboard

Older versions served `/dashboard?token=` and `/stats?token=` from the telemetry
Worker. Once the new dashboard works, from `telemetry/`:

```sh
wrangler deploy                      # drops the old routes, adds the rate limit
wrangler secret delete STATS_TOKEN
```

## Read your numbers

Open `https://insta-scout-dashboard.<you>.workers.dev` and log in. It shows
installs / active today / active 30d, a daily-active bar chart, and a by-version
table, all distinct-install-ID counts. Auto-refreshes every 60s.

Ad-hoc queries:

```sh
wrangler d1 execute insta-scout-telemetry --remote \
  --command "SELECT day, COUNT(DISTINCT id) FROM pings GROUP BY day ORDER BY day DESC LIMIT 30"
```

## Free-tier headroom

Workers 100k req/day; D1 100k writes/day, 5M reads/day. One write per
install/day means tens of thousands of daily actives fit free. The GitHub
`latest` lookup is cached 1h via the Workers Cache API.
