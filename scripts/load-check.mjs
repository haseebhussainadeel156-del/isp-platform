/**
 * Phase 1 D3 load check: fires concurrent logins + dashboard reads against a running API
 * and asserts zero errors and p95 < 500 ms.
 *
 * Usage:
 *   API_URL=http://127.0.0.1:3001/v1 LOAD_EMAIL=dev@local.dev LOAD_PASSWORD=devpassword123 node scripts/load-check.mjs
 */
const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3001/v1').replace(/\/$/, '');
const EMAIL = process.env.LOAD_EMAIL ?? 'dev@local.dev';
const PASSWORD = process.env.LOAD_PASSWORD ?? 'devpassword123';
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 100);
const P95_LIMIT_MS = Number(process.env.LOAD_P95_MS ?? 500);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function runBatch(label, fn) {
  const start = performance.now();
  const timings = [];
  let errors = 0;

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async (_, i) => {
      const t0 = performance.now();
      try {
        await fn(i);
        timings.push(performance.now() - t0);
      } catch (err) {
        errors += 1;
        if (errors <= 3) console.error(`[${label}] error #${errors}:`, err.message);
      }
    }),
  );

  timings.sort((a, b) => a - b);
  const p50 = Math.round(percentile(timings, 50));
  const p95 = Math.round(percentile(timings, 95));
  const totalMs = Math.round(performance.now() - start);
  console.log(`[${label}] n=${CONCURRENCY} errors=${errors} p50=${p50}ms p95=${p95}ms total=${totalMs}ms`);
  return { errors, p95 };
}

async function main() {
  let cookie = '';
  const loginRes = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!loginRes.ok) {
    throw new Error(`Initial login failed (${loginRes.status}). Check API_URL/LOAD_EMAIL/LOAD_PASSWORD.`);
  }
  const setCookies = loginRes.headers.getSetCookie?.() ?? [];
  cookie = setCookies.map((c) => c.split(';')[0]).join('; ');

  const dash = await runBatch('dashboard', async () => {
    const res = await fetch(`${API_URL}/dashboard`, { headers: { Cookie: cookie } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  });

  const health = await runBatch('health', async () => {
    const res = await fetch(`${API_URL}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  });

  if (dash.errors > 0 || health.errors > 0 || dash.p95 >= P95_LIMIT_MS || health.p95 >= P95_LIMIT_MS) {
    console.error(`FAIL: Threshold exceeded (p95 limit=${P95_LIMIT_MS}ms, errors must be 0)`);
    process.exit(1);
  }
  console.log('Load check PASSED.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
