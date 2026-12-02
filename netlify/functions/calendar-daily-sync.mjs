// netlify/functions/calendar-daily-sync.mjs -- Netlify Scheduled Function: the daily calendar update, with no PC needed.
// Schedule: netlify.toml [functions."calendar-daily-sync"] schedule = "0 11 * * *" (11:00 UTC = 05:00 CST / 06:00 CDT). One place only.
// It does what the PC runner scripts/calendar-daily-sync.js does, with the SAME code: ./lib/calendar/daily-sync-core.js
// (feed read, compare, write the saved copy, history, schedule actions and en_cal_check_<pid> through the same kv rows and version checks).
// Env (names only, never logged): SUPABASE_URL, SUPABASE_SECRET_KEY (same as kv-sync.js and supabase-keepalive.js).
// Optional env CALENDAR_SYNC_DRY_RUN=1: read and plan, write nothing (for a test on a branch deploy).
// Netlify scheduled functions have a 30 second limit; the feed read and parse take about 1 second.
// The log lines hold counts and key names only: no feed address and no key.
import core from './lib/calendar/daily-sync-core.js';
import { buildSnapshot } from './lib/calendar/snapshot.mjs';

const TAG = '[calendar-daily-sync] ';

// deps (tests only): env, fetchImpl (feed AND database calls), store (instead of the database), now, buildSnapshot, dryRun.
export function makeHandler(deps = {}) {
  return async function handler() {
    const env = deps.env || process.env;
    const fetchImpl = deps.fetchImpl || fetch;
    let store = deps.store;
    if (!store) {
      if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
        console.error(TAG + 'FAIL: SUPABASE_URL or SUPABASE_SECRET_KEY is not set');
        return { statusCode: 500, body: 'not configured' };
      }
      store = core.remoteStore(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, fetchImpl);
    }
    const dryRun = deps.dryRun !== undefined ? !!deps.dryRun : env.CALENDAR_SYNC_DRY_RUN === '1';
    const log = deps.log || ((line) => console.log(TAG + line));
    try {
      const r = await core.run({ store, buildSnapshot: deps.buildSnapshot || buildSnapshot, fetchImpl, now: deps.now || new Date(), dryRun, log });
      const text = r.results.map((x) => x.pid + ':' + x.status).join(' ') || 'no feeds';
      if (r.exitCode === 0) {
        console.log(TAG + 'OK: ' + text);
        return { statusCode: 200, body: 'ok' };
      }
      console.error(TAG + 'FAIL (exit ' + r.exitCode + '): ' + text);
      return { statusCode: 500, body: 'calendar sync failed' };
    } catch (err) {
      console.error(TAG + 'FAIL:', err && err.message);
      return { statusCode: 500, body: 'calendar sync failed' };
    }
  };
}

export const handler = makeHandler();
