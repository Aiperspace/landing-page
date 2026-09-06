// Keeps the free-tier Supabase project from auto-pausing.
//
// The pause timer only resets on real DATABASE activity. A request that gets
// served or rejected at the API gateway (e.g. a 401 from a stale key, or a 404
// from the schema cache) never touches Postgres and does NOT count — which is
// why an earlier version that accepted any HTTP response kept "succeeding"
// while the project paused anyway.
//
// So this calls a tiny SQL function, keep_alive(), which executes a real query
// in Postgres and returns 200. Create it once (SQL Editor):
//
//   create or replace function public.keep_alive()
//   returns text language sql security definer set search_path = public
//   as $$ select 'alive'::text $$;
//   grant execute on function public.keep_alive() to anon;
//
// A non-2xx response now FAILS the job on purpose, so a stale key or missing
// function is visible instead of silently masked. Set SUPABASE_URL and
// SUPABASE_ANON_KEY as repo secrets so a key rotation is a config change, not
// a code change.

const SUPABASE_URL =
  process.env.SUPABASE_URL || 'https://yhgixboluietgtuioknl.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

if (!SUPABASE_ANON_KEY) {
  console.error(
    'Missing SUPABASE_ANON_KEY. Set it as a repo secret (Settings -> Secrets -> Actions) ' +
      'to the current anon key from Supabase Settings -> API.',
  );
  process.exit(1);
}

const base = SUPABASE_URL.replace(/\/$/, '');
const headers = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  'Content-Type': 'application/json',
};
const stamp = new Date().toISOString();

try {
  const res = await fetch(`${base}/rest/v1/rpc/keep_alive`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  const body = await res.text();

  if (!res.ok) {
    console.error(`[${stamp}] keep-alive FAILED: HTTP ${res.status} ${body.slice(0, 200)}`);
    if (res.status === 401) {
      console.error('401 = the anon key is invalid/stale. Update the SUPABASE_ANON_KEY secret.');
    } else if (res.status === 404) {
      console.error("404 = the keep_alive() function does not exist. Create it in the SQL Editor (see this file's header).");
    }
    process.exit(1);
  }

  // A 2xx here means a real SQL query ran in Postgres — actual DB activity.
  console.log(`[${stamp}] keep-alive OK: DB query ran (HTTP ${res.status}, ${body.trim() || 'ok'})`);
} catch (err) {
  const code = err.cause?.code || err.code || '';
  console.error(`[${stamp}] keep-alive ERROR: ${err.message}${code ? ` (${code})` : ''}`);
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED') {
    console.error(
      'The host did not respond. The project is PAUSED or the URL is wrong. ' +
        'A paused free-tier project must be restored once from the dashboard ' +
        '(this job only PREVENTS pausing, it cannot wake a sleeping project).',
    );
  }
  process.exit(1);
}
