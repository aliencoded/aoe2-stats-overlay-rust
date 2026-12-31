// AoE2 Insta Scout — telemetry + update-check Worker (Cloudflare Workers + D1).
//
// Routes:
//   POST /check  { id, v, os }  -> logs ONE row per install per day to D1,
//                                  returns { latest } (newest GitHub release tag).
//
// This Worker is public and write-only: it never returns metrics. Reading them
// is the job of the separate, login-protected Worker (not in this repo).
//
// Privacy: `id` is a RANDOM client-generated UUID (see installId() in main.js).
// We never receive a Steam ID, profile, player name, or match data — only the
// anonymous install id, the app version, and a coarse OS tag. The app only
// calls this Worker when the telemetry toggle is ON; when OFF it talks to the
// GitHub API directly and this Worker never sees it.

const GH_LATEST = 'https://api.github.com/repos/aliencoded/aoe2-stats-overlay-rust/releases/latest';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    // --- boot ping: log + return latest version ---------------------------
    if (url.pathname === '/check' && req.method === 'POST') {
      if (await isRateLimited(req, env)) {
        return new Response('rate limited', { status: 429, headers: CORS });
      }
      let body = {};
      try { body = await req.json(); } catch (_) {}
      const id = String(body.id || '').slice(0, 64);
      const v = String(body.v || '').slice(0, 16);
      const os = String(body.os || '').slice(0, 16);
      // Only accept a plausible UUID-shaped id; ignore anything else.
      if (/^[0-9a-fA-F-]{8,64}$/.test(id) && env.DB) {
        const day = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
        ctx.waitUntil(
          env.DB.prepare(
            'INSERT INTO pings (id, day, version, os) VALUES (?, ?, ?, ?) ' +
            'ON CONFLICT(id, day) DO UPDATE SET version = excluded.version, os = excluded.os'
          ).bind(id, day, v, os).run().catch(() => {})
        );
      }
      const latest = await getLatest(ctx);
      return json({ latest }, CORS);
    }

    return new Response('AoE2 Insta Scout telemetry worker', { headers: CORS });
  },
};

// Per-IP limit (see [[ratelimits]] in wrangler.toml). The IP is only the counter
// key; we never store it. Fails open: a limiter problem must not cost real users
// their update check.
async function isRateLimited(req, env) {
  const ip = req.headers.get('cf-connecting-ip');
  if (!env.CHECK_LIMITER || !ip) return false;
  try {
    const { success } = await env.CHECK_LIMITER.limit({ key: ip });
    return !success;
  } catch (_) {
    return false;
  }
}

// Newest GitHub release tag, cached 1h via the Workers Cache API (avoids
// hammering GitHub's unauthenticated rate limit from the shared egress IP).
async function getLatest(ctx) {
  const cache = caches.default;
  const cacheKey = new Request('https://insta-scout-cache/latest');
  const hit = await cache.match(cacheKey);
  if (hit) return await hit.text();
  let tag = '';
  try {
    const r = await fetch(GH_LATEST, {
      headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'insta-scout-worker' },
    });
    if (r.ok) {
      const d = await r.json();
      tag = (d.tag_name || '').replace(/^v/, '');
    }
  } catch (_) {}
  ctx.waitUntil(cache.put(cacheKey, new Response(tag, { headers: { 'Cache-Control': 'max-age=3600' } })));
  return tag;
}

function json(obj, headers) {
  return new Response(JSON.stringify(obj), {
    headers: { 'content-type': 'application/json', ...headers },
  });
}
