// AoE2 Insta Scout — private metrics dashboard (Cloudflare Workers + D1).
//
// Reads the same D1 database that ../src/worker.js writes to.
//
// Login is handled by Cloudflare Access, which must be enabled on this Worker
// (see ../README.md). `ctx.access` is set by Cloudflare only when Access has
// authenticated the request. Everything here fails closed: if Access is off, or
// OWNER_EMAIL is unset or doesn't match, the answer is 403 and no query runs.

export default {
  async fetch(req, env, ctx) {
    if (!(await isOwner(env, ctx))) return text('forbidden', 403);

    const url = new URL(req.url);
    if (url.pathname !== '/' || req.method !== 'GET') return text('not found', 404);
    if (!env.DB) return text('no DB binding', 500);

    return new Response(renderDashboard(await queryStats(env)), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  },
};

// Second check behind the Access policy, so a policy that is accidentally too
// broad still doesn't let anyone else in.
async function isOwner(env, ctx) {
  if (!ctx.access || !env.OWNER_EMAIL) return false;
  try {
    const identity = await ctx.access.getIdentity();
    const email = String(identity?.email || '').trim().toLowerCase();
    return email !== '' && email === env.OWNER_EMAIL.trim().toLowerCase();
  } catch (_) {
    return false;
  }
}

function text(body, status) {
  return new Response(body, { status, headers: { 'cache-control': 'no-store' } });
}

async function queryStats(env) {
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const installs = await env.DB.prepare('SELECT COUNT(DISTINCT id) AS c FROM pings').first('c');
  const dau = await env.DB.prepare('SELECT COUNT(DISTINCT id) AS c FROM pings WHERE day = ?').bind(today).first('c');
  const mau = await env.DB.prepare('SELECT COUNT(DISTINCT id) AS c FROM pings WHERE day >= ?').bind(monthAgo).first('c');
  const byVersion = (await env.DB.prepare(
    'SELECT version, COUNT(DISTINCT id) AS c FROM pings WHERE day >= ? GROUP BY version ORDER BY c DESC'
  ).bind(monthAgo).all()).results;
  const perDay = (await env.DB.prepare(
    'SELECT day, COUNT(DISTINCT id) AS c FROM pings GROUP BY day ORDER BY day DESC LIMIT 30'
  ).all()).results;
  return { installs: installs || 0, dau: dau || 0, mau: mau || 0, byVersion, perDay };
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderDashboard(s) {
  const days = [...s.perDay].reverse(); // oldest → newest for the chart
  const max = Math.max(1, ...days.map(d => d.c));
  const bars = days.map(d => {
    const h = Math.round((d.c / max) * 100);
    return `<div class="bar" title="${esc(d.day)}: ${d.c}"><span style="height:${h}%"></span><em>${esc(d.day.slice(5))}</em></div>`;
  }).join('');
  const verRows = (s.byVersion.length ? s.byVersion : [{ version: '—', c: 0 }]).map(v =>
    `<tr><td>${esc(v.version || '—')}</td><td class="n">${v.c}</td></tr>`).join('');
  const card = (label, val) => `<div class="card"><div class="v">${val}</div><div class="l">${label}</div></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Insta Scout — installs</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;font:15px/1.4 system-ui,Segoe UI,sans-serif;background:#15171c;color:#e7e9ee;padding:28px}
  h1{font-size:18px;font-weight:600;margin:0 0 4px}
  .sub{color:#8a909c;font-size:13px;margin-bottom:24px}
  .cards{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:28px}
  .card{background:#1e2128;border:1px solid #2a2e37;border-radius:12px;padding:18px 22px;min-width:140px}
  .card .v{font-size:34px;font-weight:700;color:#7fb2ff}
  .card .l{color:#8a909c;font-size:12px;text-transform:uppercase;letter-spacing:.06em;margin-top:4px}
  h2{font-size:13px;color:#8a909c;text-transform:uppercase;letter-spacing:.06em;margin:24px 0 10px}
  .chart{display:flex;align-items:flex-end;gap:4px;height:140px;background:#1e2128;border:1px solid #2a2e37;border-radius:12px;padding:14px 14px 26px}
  .bar{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;position:relative}
  .bar span{width:100%;max-width:22px;background:linear-gradient(#7fb2ff,#3a6fb0);border-radius:3px 3px 0 0;min-height:2px}
  .bar em{position:absolute;bottom:-20px;font-style:normal;font-size:9px;color:#6b7280;white-space:nowrap;transform:rotate(0)}
  table{border-collapse:collapse;min-width:240px;background:#1e2128;border:1px solid #2a2e37;border-radius:12px;overflow:hidden}
  td{padding:9px 16px;border-top:1px solid #2a2e37}
  tr:first-child td{border-top:0}
  td.n{text-align:right;font-variant-numeric:tabular-nums;color:#7fb2ff;font-weight:600}
  .foot{color:#5b616e;font-size:11px;margin-top:24px}
</style></head><body>
  <h1>AoE2 Insta Scout — installs</h1>
  <div class="sub">Unique installs = distinct anonymous install IDs. Auto-refreshes every 60s.</div>
  <div class="cards">
    ${card('Installs (all-time)', s.installs)}
    ${card('Active today', s.dau)}
    ${card('Active 30d', s.mau)}
  </div>
  <h2>Daily active (last ${days.length || 0} days)</h2>
  <div class="chart">${bars || '<span style="color:#5b616e">no data yet</span>'}</div>
  <h2>By version (30d)</h2>
  <table>${verRows}</table>
  <div class="foot">Distinct-ID counts from D1. Re-launches dedupe per day. Refreshes on its own.</div>
  <script>setTimeout(()=>location.reload(),60000)</script>
</body></html>`;
}
